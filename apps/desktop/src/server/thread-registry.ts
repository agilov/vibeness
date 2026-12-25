import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { type ChatMove, type ChatMoves, type DevtoolsChats, chatLink, configFolder, loginFolders, ownLoginFolders, readTranscript, type SubagentMessage } from '@vibeness/agent-core';
import { AcpSessionManager, type HarnessInfoAccess, type PersistedSessionState } from './acp-session.ts';
import {
  type ImportedSessionIndexEntry,
  type ParsedCliTranscript,
  parseCliSessionTranscript,
  resolveCliSessionFile,
} from './cli-sessions.ts';
import type { GuestLimits } from './guest-session.ts';
import type { ChatCopy, ChatMessage, ServerEvent, ThreadSummary } from './types.ts';

/** Where an imported chat comes from. It stays there: this chat is a copy. */
interface CopyOrigin {
  providerId: string;
  sessionId: string;
  filePath: string;
  /** The original as it is shown here. Unknown for chats of earlier versions. */
  mtimeMs: number;
  last?: string;
  textOnly?: boolean;
}

const HARNESS_NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', pi: 'Pi' };
const nameOf = (providerId: string) => HARNESS_NAMES[providerId] ?? providerId;
const ACTIVE_MS = 10 * 60_000;

/** Changes with everything that is said in a chat. */
function endOf(messages: ChatMessage[]): string {
  const last = messages.at(-1);
  const size = (last?.parts ?? []).reduce(
    (n, p) => n + (p.type === 'tool-call' ? (p.result === undefined ? 0 : 1 + String(p.result).length) : p.text.length),
    0,
  );
  return `${messages.length}|${last?.id}|${last?.parts.length}|${size}`;
}

/** The website a chat belongs to; see `guests.ts`. */
export interface ThreadGuest {
  grantId: string;
  origin: string;
  limits: GuestLimits;
}

interface PersistedThreadEntry {
  id: string;
  createdAt: number;
  updatedAt: number;
  customTitle: string | null;
  cwd?: string;
  source?: 'vibeness' | 'cli';
  origin?: CopyOrigin;
  /** Until 0.1 an imported chat went on in the session itself, in this file. */
  externalFilePath?: string;
  lastSyncedMtimeMs?: number;
  guest?: ThreadGuest;
  session: PersistedSessionState;
}

interface PersistedStore {
  version: 1;
  lastActiveThreadId: string | null;
  preferredProviderId?: string | null;
  threads: PersistedThreadEntry[];
}

export interface ThreadRecord {
  id: string;
  createdAt: number;
  updatedAt: number;
  cwd: string;
  boundTabId: string | null;
  customTitle: string | null;
  source?: 'vibeness' | 'cli';
  origin?: CopyOrigin;
  originChanged: boolean;
  guest?: ThreadGuest;
  manager: AcpSessionManager;
  lastSummaryKey: string;
  wasRunning: boolean;
  wasPending: number;
}

function deriveThreadTitle(manager: AcpSessionManager, customTitle: string | null): string {
  if (customTitle && customTitle.trim()) {
    return customTitle.trim();
  }
  const snap = manager.getSnapshot();
  if (snap.sessionTitle && snap.sessionTitle.trim()) {
    return snap.sessionTitle.trim();
  }
  const firstUser = snap.messages.find((m) => m.role === 'user');
  if (firstUser) {
    const textPart = firstUser.parts.find((p) => p.type === 'text');
    const raw = (textPart && textPart.type === 'text' ? textPart.text : '').replace(/\s+/g, ' ').trim();
    if (raw) {
      return raw.length > 48 ? `${raw.slice(0, 47)}…` : raw;
    }
  }
  return 'New chat';
}

/** Earlier versions let an imported chat and its harness write into one session. From now on it is a copy. */
function readOrigin(entry: PersistedThreadEntry): { origin?: CopyOrigin; restore: PersistedSessionState } {
  const { origin, externalFilePath, session } = entry;
  if (origin || entry.source !== 'cli' || !externalFilePath || !session.sessionId || !session.providerId) return { origin, restore: session };
  // With another file the user has switched the harness, and the session is our own.
  if (!path.basename(externalFilePath).includes(session.sessionId)) return { restore: session };
  return {
    origin: {
      providerId: session.providerId,
      sessionId: session.sessionId,
      filePath: externalFilePath,
      mtimeMs: Math.max(entry.lastSyncedMtimeMs ?? 0, entry.updatedAt ?? 0),
    },
    restore: { ...session, sessionId: null, copyOf: session.sessionId },
  };
}

/** Chats can be moved between Vibeness and Web DevTools; see `ChatMoves`. */
export interface MoveAccess {
  moves: ChatMoves;
  devtools: DevtoolsChats;
  /** This list of chats, as an owner. */
  owner: string;
}

/** The user has to see what was said in the original before a message can follow it. */
export class OriginalChanged extends Error {}

export class ThreadRegistry extends EventEmitter {
  private readonly cwd: string;
  private readonly storePath: string;
  private readonly getMcpUrl: (threadId: string) => string | null;
  private readonly onThreadDisposed?: (threadId: string) => void;
  private readonly onThreadDeleted?: (info: {
    threadId: string;
    providerId: string;
    externalSessionId: string | null;
  }) => void;
  private readonly getEnvOverrides?: (providerId: string) => Record<string, string>;
  private threads = new Map<string, ThreadRecord>();
  private lastActiveThreadId: string | null = null;
  private preferredProviderId: string | null = null;
  private readonly info?: HarnessInfoAccess;
  private readonly moving?: MoveAccess;
  private disposed = false;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(
    cwd: string,
    getMcpUrl: (threadId: string) => string | null,
    onThreadDisposed?: (threadId: string) => void,
    storePath?: string,
    getEnvOverrides?: (providerId: string) => Record<string, string>,
    onThreadDeleted?: (info: {
      threadId: string;
      providerId: string;
      externalSessionId: string | null;
    }) => void,
    info?: HarnessInfoAccess,
    moving?: MoveAccess,
  ) {
    super();
    this.info = info;
    this.moving = moving;
    this.cwd = cwd;
    this.storePath = storePath || path.join(cwd, '.vibeness-threads.json');
    this.getMcpUrl = getMcpUrl;
    this.onThreadDisposed = onThreadDisposed;
    this.onThreadDeleted = onThreadDeleted;
    this.getEnvOverrides = getEnvOverrides;
    this.loadFromDisk();
    this.dropMoved();
    if (this.threads.size === 0) {
      this.createThread();
    }
  }

  private loadFromDisk(): void {
    try {
      if (!existsSync(this.storePath)) return;
      const raw = readFileSync(this.storePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedStore>;
      if (parsed.version !== 1 || !Array.isArray(parsed.threads)) return;

      if (typeof parsed.preferredProviderId === 'string' && parsed.preferredProviderId.trim()) {
        this.preferredProviderId = parsed.preferredProviderId.trim();
      }
      for (const entry of parsed.threads) {
        if (!entry || typeof entry.id !== 'string' || !entry.session) continue;
        // Skip empty unstarted threads when restoring across restarts
        if (!entry.session.sessionId && (!entry.session.messages || entry.session.messages.length === 0)) {
          continue;
        }
        this.attachThread({
          id: entry.id,
          createdAt: typeof entry.createdAt === 'number' ? entry.createdAt : Date.now(),
          updatedAt: typeof entry.updatedAt === 'number' ? entry.updatedAt : Date.now(),
          cwd: typeof entry.cwd === 'string' && entry.cwd.trim() ? entry.cwd : this.cwd,
          customTitle: typeof entry.customTitle === 'string' ? entry.customTitle : null,
          boundTabId: null,
          source: entry.source,
          guest: entry.guest,
          ...readOrigin(entry),
        });
      }

      if (parsed.lastActiveThreadId && this.threads.has(parsed.lastActiveThreadId)) {
        this.lastActiveThreadId = parsed.lastActiveThreadId;
      }
    } catch {
      // Corrupt or unreadable cache file — start clean
    }
  }

  private scheduleSave(): void {
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushToDisk();
    }, 400);
    this.saveTimer.unref();
  }

  private flushToDisk(): void {
    try {
      const dir = path.dirname(this.storePath);
      mkdirSync(dir, { recursive: true });

      const serializedThreads: PersistedThreadEntry[] = [];
      for (const rec of this.threads.values()) {
        const state = rec.manager.exportState();
        // Keep only threads that have messages or a bound ACP session
        if (!state.sessionId && state.messages.length === 0) continue;
        // Strip oversized base64 blobs so the cache stays snappy
        const slimMessages = state.messages.map((m) => ({
          ...m,
          segments: m.segments?.map((seg) =>
            seg.type === 'file' && seg.attachment.data && seg.attachment.data.length > 260_000
              ? { ...seg, attachment: { ...seg.attachment, data: undefined } }
              : seg,
          ),
          attachments: m.attachments?.map((att) =>
            att.data && att.data.length > 260_000 ? { ...att, data: undefined } : att,
          ),
        }));
        serializedThreads.push({
          id: rec.id,
          createdAt: rec.createdAt,
          updatedAt: rec.updatedAt,
          customTitle: rec.customTitle,
          cwd: rec.cwd,
          source: rec.source,
          origin: rec.origin,
          guest: rec.guest,
          session: { ...state, messages: slimMessages },
        });
      }

      const payload: PersistedStore = {
        version: 1,
        lastActiveThreadId: this.lastActiveThreadId,
        preferredProviderId: this.preferredProviderId,
        threads: serializedThreads,
      };
      const tmpPath = `${this.storePath}.tmp`;
      writeFileSync(tmpPath, JSON.stringify(payload), 'utf8');
      renameSync(tmpPath, this.storePath);
    } catch {
      // Ignore disk write errors (e.g. read-only filesystem)
    }
  }

  private attachThread(params: {
    id: string;
    createdAt: number;
    updatedAt: number;
    cwd?: string;
    customTitle: string | null;
    boundTabId: string | null;
    fromThreadId?: string;
    source?: 'vibeness' | 'cli';
    origin?: CopyOrigin;
    guest?: ThreadGuest;
    restore?: PersistedSessionState;
  }): ThreadRecord {
    const { id } = params;
    const threadCwd = params.cwd || this.cwd;
    const candidate =
      !params.restore && !params.guest
        ? (params.fromThreadId ? this.threads.get(params.fromThreadId) : undefined) ||
          (this.lastActiveThreadId ? this.threads.get(this.lastActiveThreadId) : undefined)
        : undefined;
    // Chats of websites and of the user never pass their settings to each other.
    const source = candidate?.guest ? undefined : candidate;
    const inheritedProviderId =
      (params.guest ? (params.guest.limits.agent ?? 'claude') : undefined) ||
      params.restore?.providerId ||
      (source ? source.manager.getSnapshot().providerId : undefined) ||
      this.preferredProviderId ||
      undefined;

    const manager = new AcpSessionManager(
      threadCwd,
      inheritedProviderId,
      () => this.getMcpUrl(id),
      params.restore,
      this.getEnvOverrides,
      { guest: params.guest?.limits, info: this.info, loadSubagents: () => this.loadSubagents(id) },
    );

    if (!params.restore && source) {
      // Inherit model & mode from the source thread so new chats feel consistent
      const snap = source.manager.getSnapshot();
      if (snap.model) void manager.setModel(snap.model);
      if (snap.mode) void manager.setMode(snap.mode);
    }

    const rec: ThreadRecord = {
      id,
      createdAt: params.createdAt,
      updatedAt: params.updatedAt,
      cwd: threadCwd,
      boundTabId: params.boundTabId,
      customTitle: params.customTitle,
      source: params.source ?? 'vibeness',
      origin: params.origin,
      originChanged: false,
      guest: params.guest,
      manager,
      lastSummaryKey: '',
      wasRunning: false,
      wasPending: 0,
    };
    const { providerId, sessionId } = manager.exportState();
    manager.offered = Boolean(sessionId && this.moving?.moves.isOffered({ providerId: providerId!, sessionId }, this.moving.owner));
    const summary = this.buildSummary(rec);
    rec.lastSummaryKey = this.summaryKey(summary);
    rec.wasRunning = summary.isRunning;
    rec.wasPending = summary.pendingPermissionCount;

    manager.on('event', (ev: ServerEvent) => {
      if (ev.type === 'session_bound' && ev.data.textOnly && rec.origin) rec.origin = { ...rec.origin, textOnly: true };
      if (ev.type === 'session_bound' || ev.type === 'message_upsert') {
        this.scheduleSave();
      }
      if (ev.type === 'message_upsert' || ev.type === 'status' || ev.type === 'snapshot') {
        const nextSummary = this.buildSummary(rec);
        const nextKey = this.summaryKey(nextSummary);
        if (nextKey !== rec.lastSummaryKey) {
          rec.lastSummaryKey = nextKey;
          // Chats are sorted by this time, so it only moves when it is the user's turn: the agent
          // has finished or asks for permission. Opening a chat or writing to it is no reason.
          const finished = rec.wasRunning && !nextSummary.isRunning;
          const asks = nextSummary.pendingPermissionCount > rec.wasPending;
          if (finished || asks) rec.updatedAt = Date.now();
          rec.wasRunning = nextSummary.isRunning;
          rec.wasPending = nextSummary.pendingPermissionCount;
          if (!rec.guest) this.lastActiveThreadId = rec.id;
          this.emit('threads_changed');
          this.scheduleSave();
        }
      }
    });

    manager.on('subagents', () => {
      this.saveSubagents(rec);
      this.announce(rec);
    });

    this.threads.set(id, rec);
    return rec;
  }

  // ─── What the subagents of a chat said, one file per chat ───
  private readonly subagentTimers = new Map<string, NodeJS.Timeout>();

  private subagentFile(threadId: string): string {
    return path.join(path.dirname(this.storePath), 'subagents', `${threadId}.json`);
  }

  private loadSubagents(threadId: string): Record<string, SubagentMessage[]> {
    try {
      return JSON.parse(readFileSync(this.subagentFile(threadId), 'utf8')) as Record<string, SubagentMessage[]>;
    } catch {
      return {};
    }
  }

  private saveSubagents(rec: ThreadRecord, now = false): void {
    if (!now) {
      if (this.subagentTimers.has(rec.id)) return;
      this.subagentTimers.set(rec.id, setTimeout(() => this.saveSubagents(rec, true), 600).unref());
      return;
    }
    clearTimeout(this.subagentTimers.get(rec.id));
    if (!this.subagentTimers.delete(rec.id)) return;
    try {
      const file = this.subagentFile(rec.id);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(rec.manager.subagents.dump()));
      renameSync(`${file}.tmp`, file);
    } catch {
      // As with the chats: they last until the core stops.
    }
  }

  private buildSummary(rec: ThreadRecord): ThreadSummary {
    const snap = rec.manager.getSnapshot();
    return {
      id: rec.id,
      title: deriveThreadTitle(rec.manager, rec.customTitle),
      status: snap.status,
      isRunning: snap.isRunning,
      messageCount: snap.messages.length,
      pendingPermissionCount: snap.pendingPermissions.length,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
      cwd: rec.cwd,
      providerId: snap.providerId,
      boundTabId: rec.boundTabId,
      source: rec.source ?? 'vibeness',
      guestOrigin: rec.guest?.origin,
      movable: !rec.guest && snap.messages.length > 0 && ['claude', 'codex'].includes(snap.providerId ?? ''),
      offered: rec.manager.offered,
      copy: this.copyState(rec),
      subagents: rec.manager.subagents.list.length > 0 ? rec.manager.subagents.list.slice(-60) : undefined,
    };
  }

  private isInDevtools({ providerId, sessionId }: CopyOrigin): boolean {
    return this.moving?.devtools.has(providerId, sessionId) ?? false;
  }

  private copyState({ origin, originChanged, manager }: ThreadRecord): ChatCopy | undefined {
    if (!origin) return undefined;
    const pending = manager.isCopy;
    const modified = pending ? (statSync(origin.filePath, { throwIfNoEntry: false })?.mtimeMs ?? 0) : 0;
    return {
      from: origin.providerId,
      fromDevtools: this.isInDevtools(origin),
      pending,
      changed: pending && originChanged,
      active: Date.now() - modified < ACTIVE_MS,
      textOnly: origin.textOnly === true,
    };
  }

  private summaryKey(s: ThreadSummary): string {
    return `${s.title}|${s.status}|${s.isRunning}|${s.messageCount}|${s.pendingPermissionCount}|${s.cwd}|${s.providerId}|${s.boundTabId ?? ''}|${s.movable}|${s.offered}|${JSON.stringify(s.copy)}|${s.subagents?.map((a) => a.id + a.state + a.title).join() ?? ''}`;
  }

  createThread(opts?: {
    fromThreadId?: string;
    boundTabId?: string;
    cwd?: string;
    guest?: ThreadGuest;
  }): ThreadRecord {
    const id = `thr_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`;
    const now = Date.now();
    const rec = this.attachThread({
      id,
      createdAt: now,
      updatedAt: now,
      cwd: opts?.cwd || this.cwd,
      customTitle: null,
      boundTabId: opts?.boundTabId ?? null,
      fromThreadId: opts?.fromThreadId,
      guest: opts?.guest,
    });
    if (!opts?.guest) this.lastActiveThreadId = id;
    this.emit('threads_changed');
    this.scheduleSave();
    return rec;
  }

  /** Unlike `getThread`, never answers with another chat. */
  findThread(threadId: string): ThreadRecord | undefined {
    return this.threads.get(threadId);
  }

  getThread(threadId?: string | null): ThreadRecord {
    if (threadId) {
      const found = this.threads.get(threadId);
      if (found) return found;
    }
    return this.getDefaultThread();
  }

  getDefaultThread(): ThreadRecord {
    if (this.lastActiveThreadId) {
      const active = this.threads.get(this.lastActiveThreadId);
      if (active) return active;
    }
    const sorted = Array.from(this.threads.values())
      .filter((t) => !t.guest)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    if (sorted.length > 0) return sorted[0];
    return this.createThread();
  }

  setBoundTab(threadId: string, tabId: string): void {
    const rec = this.threads.get(threadId);
    if (!rec) return;
    if (!rec.guest) this.lastActiveThreadId = rec.id;
    if (rec.boundTabId !== tabId) {
      rec.boundTabId = tabId;
      rec.updatedAt = Date.now();
      rec.lastSummaryKey = this.summaryKey(this.buildSummary(rec));
      this.emit('threads_changed');
    }
  }

  renameThread(threadId: string, title: string): void {
    const rec = this.threads.get(threadId);
    if (!rec) return;
    const cleaned = title.replace(/\s+/g, ' ').trim().slice(0, 80);
    rec.customTitle = cleaned || null;
    rec.lastSummaryKey = this.summaryKey(this.buildSummary(rec));
    this.emit('threads_changed');
    this.scheduleSave();
  }

  deleteThread(threadId: string): { nextThreadId: string } {
    const rec = this.threads.get(threadId);
    if (rec) {
      const { providerId, sessionId } = rec.manager.exportState();
      if (sessionId) this.moving?.moves.withdraw({ providerId: providerId!, sessionId }, this.moving.owner);
      this.onThreadDeleted?.({ threadId, providerId: providerId!, externalSessionId: sessionId });
    }
    return this.removeThread(threadId);
  }

  /** Takes the chat out of the list. Its session stays where it is. */
  private removeThread(threadId: string): { nextThreadId: string } {
    this.threads.get(threadId)?.manager.dispose();
    clearTimeout(this.subagentTimers.get(threadId));
    this.subagentTimers.delete(threadId);
    if (this.threads.delete(threadId)) this.onThreadDisposed?.(threadId);
    rmSync(this.subagentFile(threadId), { force: true });

    if (this.threads.size === 0) {
      const fresh = this.createThread();
      return { nextThreadId: fresh.id };
    }

    if (this.lastActiveThreadId === threadId) {
      this.lastActiveThreadId = null;
      this.lastActiveThreadId = this.getDefaultThread().id;
    }

    this.emit('threads_changed');
    this.scheduleSave();
    return { nextThreadId: this.getDefaultThread().id };
  }

  getPreferredProviderId(): string | null {
    return this.preferredProviderId;
  }

  setPreferredProviderId(providerId: string): void {
    if (!providerId.trim()) return;
    this.preferredProviderId = providerId.trim();
    this.scheduleSave();
  }

  /** Which chat here a session of a harness belongs to, or was copied to last. */
  getImportedSessionIndex(): Map<string, ImportedSessionIndexEntry> {
    const map = new Map<string, ImportedSessionIndexEntry>();
    const records = [...this.threads.values()].sort((a, b) => a.createdAt - b.createdAt);
    for (const { id, origin } of records) {
      if (origin) map.set(`${origin.providerId}:${origin.sessionId}`, { threadId: id, isCopy: true });
    }
    for (const rec of records) {
      const { providerId, sessionId } = rec.manager.exportState();
      if (sessionId) map.set(`${providerId}:${sessionId}`, { threadId: rec.id, isCopy: false });
    }
    return map;
  }

  /** Opens a session of a harness as a copy, or the chat that is here already, unless `again`. */
  importCliThread(transcript: ParsedCliTranscript, filePath: string, again = false): ThreadRecord {
    const { providerId, externalSessionId: sessionId } = transcript;
    const known = this.getImportedSessionIndex().get(`${providerId}:${sessionId}`);
    if (known && !(again && known.isCopy)) return this.threads.get(known.threadId)!;

    const rec = this.attachThread({
      id: `thr_cli_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`,
      // The copy is made now; its place in the list is that of the conversation.
      createdAt: Date.now(),
      updatedAt: transcript.updatedAt,
      cwd: transcript.cwd || this.cwd,
      customTitle: null,
      boundTabId: null,
      source: 'cli',
      origin: { providerId, sessionId, filePath, mtimeMs: transcript.mtimeMs, last: endOf(transcript.messages) },
      restore: {
        providerId,
        sessionId: null,
        copyOf: sessionId,
        sessionTitle: transcript.title,
        model: transcript.model,
        mode: 'default',
        usage: null,
        messages: transcript.messages,
      },
    });
    this.emit('threads_changed');
    this.scheduleSave();
    return rec;
  }

  private announce(rec: ThreadRecord): void {
    const key = this.summaryKey(this.buildSummary(rec));
    if (key === rec.lastSummaryKey) return;
    rec.lastSummaryKey = key;
    this.emit('threads_changed');
    this.scheduleSave();
  }

  /** Looks whether the original of a copy has gone on. Changes nothing but the sign for it. */
  private lookAtOriginal(rec: ThreadRecord): void {
    const { origin } = rec;
    if (!origin || rec.originChanged || !rec.manager.isCopy) return;
    const modified = statSync(origin.filePath, { throwIfNoEntry: false })?.mtimeMs ?? 0;
    if (modified > origin.mtimeMs) {
      const now = parseCliSessionTranscript(origin.providerId, origin.filePath)?.messages ?? [];
      const known = origin.mtimeMs;
      rec.originChanged = origin.last ? endOf(now) !== origin.last : now.some((m) => m.role === 'user' && m.createdAt > known);
      if (!rec.originChanged) rec.origin = { ...origin, mtimeMs: modified };
    }
    this.announce(rec);
  }

  /** Shows the original of a copy as it is now. Only until the first message makes the copy a chat of its own. */
  updateCopy(threadId: string): void {
    const rec = this.threads.get(threadId);
    if (!rec?.origin || !rec.manager.isCopy) throw new Error('This chat is on its own already.');
    const parsed = parseCliSessionTranscript(rec.origin.providerId, rec.origin.filePath);
    if (!parsed) throw new Error('The original is gone.');
    rec.origin = { ...rec.origin, mtimeMs: parsed.mtimeMs, last: endOf(parsed.messages) };
    rec.originChanged = false;
    rec.manager.showOriginal(parsed.messages);
    this.announce(rec);
    this.scheduleSave();
  }

  private loginOf(providerId: string): Record<string, string> {
    return { ...ownLoginFolders(), ...loginFolders(this.getEnvOverrides?.(providerId) ?? {}) };
  }

  /**
   * Call before the session of a chat is used. The agent would copy all of the original, so what is shown here
   * has to be all of it, too. Throws with a reason for the user.
   */
  assertReady(threadId: string): void {
    const rec = this.threads.get(threadId);
    if (!rec?.origin || !rec.manager.isCopy || rec.manager.getSnapshot().isRunning) return;
    const { providerId, sessionId } = rec.origin;
    const place = this.isInDevtools(rec.origin) ? 'Web DevTools' : nameOf(providerId);
    this.lookAtOriginal(rec);
    if (readTranscript(providerId, sessionId, this.loginOf(providerId))?.busy) {
      throw new Error(`The agent is still answering in the original of this chat, in ${place}. Wait until it is done.`);
    }
    if (rec.originChanged) throw new OriginalChanged(`The original has gone on in ${place}. Update this copy first.`);
  }

  // ─── Moving a chat ───

  /** Offers the chat to whoever gets the link. It stays here until the link is used. */
  async offer(threadId: string): Promise<string> {
    const rec = this.threads.get(threadId);
    if (!rec || !this.moving || !this.buildSummary(rec).movable) throw new Error('This chat cannot be moved.');
    const { manager } = rec;
    const busy = () => {
      if (manager.getSnapshot().isRunning || manager.subagents.active) throw new Error('Wait until the agent is done, or stop it first.');
    };
    busy();
    this.assertReady(threadId);
    const sessionId = await manager.ownSession();
    busy();
    const providerId = manager.exportState().providerId as ChatMove['providerId'];
    const link = chatLink(providerId, sessionId);
    if (!link || !readTranscript(providerId, sessionId, this.loginOf(providerId))) throw new Error('This chat has no session to move.');
    manager.stopAgent();
    this.moving.moves.offer({ providerId, sessionId, title: this.buildSummary(rec).title, env: this.loginOf(providerId), from: this.moving.owner });
    manager.offered = true;
    this.announce(rec);
    return link;
  }

  /** The user keeps the chat here after all. */
  withdraw(threadId: string): void {
    const rec = this.threads.get(threadId);
    const { providerId, sessionId } = rec?.manager.exportState() ?? {};
    if (!rec || !providerId || !sessionId) return;
    this.moving?.moves.withdraw({ providerId, sessionId }, this.moving.owner);
    rec.manager.offered = false;
    this.announce(rec);
  }

  /** Takes over the chat of an offer. Throws, and leaves it where it is, if it cannot go on here. */
  take(move: ChatMove): ThreadRecord {
    if (!this.moving) throw new Error('This chat cannot be moved.');
    const own = this.getImportedSessionIndex().get(`${move.providerId}:${move.sessionId}`);
    if (move.from === this.moving.owner && own) return this.threads.get(own.threadId)!;
    const file = resolveCliSessionFile(move.providerId, move.sessionId, () => ({
      [move.providerId === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME']: configFolder(move.providerId, move.env),
    }));
    const parsed = file && parseCliSessionTranscript(move.providerId, file);
    if (!parsed) throw new Error('The session of this chat is gone.');
    if (readTranscript(move.providerId, move.sessionId, move.env)?.busy) {
      throw new Error('The agent is still answering in this chat. Paste the link again when it is done.');
    }
    if (!existsSync(parsed.cwd)) throw new Error(`The folder of this chat is gone: ${parsed.cwd}`);
    this.moving.moves.claim(move, this.moving.owner);
    const rec = this.attachThread({
      id: `thr_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`,
      createdAt: parsed.createdAt,
      updatedAt: Date.now(),
      cwd: parsed.cwd,
      customTitle: move.title,
      boundTabId: null,
      restore: {
        providerId: move.providerId,
        sessionId: move.sessionId,
        sessionTitle: parsed.title,
        model: parsed.model,
        mode: 'default',
        usage: null,
        messages: parsed.messages,
      },
    });
    this.lastActiveThreadId = rec.id;
    this.emit('threads_changed');
    this.scheduleSave();
    return rec;
  }

  /** Drops the chats that somebody has taken over. */
  dropMoved(): void {
    if (!this.moving) return;
    for (const move of this.moving.moves.claimedFrom(this.moving.owner)) {
      const rec = [...this.threads.values()].find((r) => {
        const { providerId, sessionId } = r.manager.exportState();
        return !r.guest && providerId === move.providerId && sessionId === move.sessionId;
      });
      if (!rec) continue;
      const { title } = this.buildSummary(rec);
      const { nextThreadId } = this.removeThread(rec.id);
      this.emit('moved', { threadId: rec.id, title, nextThreadId });
    }
  }

  /** What other programs did in the meantime. Cheap: files are only read after they have changed. */
  lookAround(): void {
    this.dropMoved();
    for (const rec of this.threads.values()) {
      // Only chats somebody looks at. The first listener is this registry.
      if (rec.manager.isCopy && rec.manager.listenerCount('event') > 1) this.lookAtOriginal(rec);
    }
  }

  /** The user's chats with their messages, for the search. Chats of websites stay out of it. */
  listForSearch(): Array<{ summary: ThreadSummary; sessionId: string | null; messages: ChatMessage[] }> {
    return Array.from(this.threads.values())
      .filter((rec) => !rec.guest)
      .map((rec) => {
        const { sessionId, copyOf, messages } = rec.manager.exportState();
        // Until it goes its own way, a copy and its original are one conversation.
        return { summary: this.buildSummary(rec), sessionId: sessionId ?? copyOf ?? null, messages };
      });
  }

  listThreads(): ThreadSummary[] {
    return Array.from(this.threads.values())
      .map((rec) => this.buildSummary(rec))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  dispose(): void {
    // A second save would write the emptied list.
    if (this.disposed) return;
    this.disposed = true;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.flushToDisk();
    for (const rec of this.threads.values()) {
      this.saveSubagents(rec, true);
      rec.manager.dispose();
    }
    this.threads.clear();
    this.lastActiveThreadId = null;
    this.removeAllListeners();
  }
}
