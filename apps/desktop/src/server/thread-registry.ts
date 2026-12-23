import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AcpSessionManager, type HarnessInfoAccess, type PersistedSessionState } from './acp-session.ts';
import {
  type ImportedSessionIndexEntry,
  type ParsedCliTranscript,
  parseCliSessionTranscript,
  resolveCliSessionFile,
} from './cli-sessions.ts';
import type { OpenClaudeSession } from './live-claude.ts';
import type { GuestLimits } from './guest-session.ts';
import type { ChatMessage, ServerEvent, ThreadSummary } from './types.ts';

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
  externalFilePath?: string;
  lastSyncedMtimeMs?: number;
  guest?: ThreadGuest;
  manager: AcpSessionManager;
  lastSummaryKey: string;
  /** Until when the agent running here knows what was said in the session. */
  agentKnowsUntil?: number;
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

function linkTo(manager: AcpSessionManager): string | undefined {
  const { providerId, sessionId } = manager.exportState();
  return sessionId && (providerId === 'claude' || providerId === 'codex') ? `vibeness://chat/${providerId}/${sessionId}` : undefined;
}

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
  ) {
    super();
    this.info = info;
    this.cwd = cwd;
    this.storePath = storePath || path.join(cwd, '.vibeness-threads.json');
    this.getMcpUrl = getMcpUrl;
    this.onThreadDisposed = onThreadDisposed;
    this.onThreadDeleted = onThreadDeleted;
    this.getEnvOverrides = getEnvOverrides;
    this.loadFromDisk();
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
      // Deduplicate persisted threads that point to the same external JSONL file
      const seenExternalFiles = new Set<string>();
      const sortedEntries = [...parsed.threads].sort(
        (a, b) => (b?.updatedAt ?? 0) - (a?.updatedAt ?? 0),
      );
      let removedDuplicates = false;

      for (const entry of sortedEntries) {
        if (!entry || typeof entry.id !== 'string' || !entry.session) continue;
        // Skip empty unstarted threads when restoring across restarts
        if (!entry.session.sessionId && (!entry.session.messages || entry.session.messages.length === 0)) {
          continue;
        }
        if (entry.externalFilePath) {
          if (seenExternalFiles.has(entry.externalFilePath)) {
            removedDuplicates = true;
            continue;
          }
          seenExternalFiles.add(entry.externalFilePath);
        }
        this.attachThread({
          id: entry.id,
          createdAt: typeof entry.createdAt === 'number' ? entry.createdAt : Date.now(),
          updatedAt: typeof entry.updatedAt === 'number' ? entry.updatedAt : Date.now(),
          cwd: typeof entry.cwd === 'string' && entry.cwd.trim() ? entry.cwd : this.cwd,
          customTitle: typeof entry.customTitle === 'string' ? entry.customTitle : null,
          boundTabId: null,
          source: entry.source,
          externalFilePath: entry.externalFilePath,
          lastSyncedMtimeMs: entry.lastSyncedMtimeMs,
          guest: entry.guest,
          restore: entry.session,
        });
      }

      if (removedDuplicates) {
        this.scheduleSave();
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
          externalFilePath: rec.externalFilePath,
          lastSyncedMtimeMs: rec.lastSyncedMtimeMs,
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
    externalFilePath?: string;
    lastSyncedMtimeMs?: number;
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
      { guest: params.guest?.limits, info: this.info },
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
      externalFilePath: params.externalFilePath,
      lastSyncedMtimeMs: params.lastSyncedMtimeMs,
      guest: params.guest,
      manager,
      lastSummaryKey: '',
      wasRunning: false,
      wasPending: 0,
    };
    const summary = this.buildSummary(rec);
    rec.lastSummaryKey = this.summaryKey(summary);
    rec.wasRunning = summary.isRunning;
    rec.wasPending = summary.pendingPermissionCount;

    manager.on('event', (ev: ServerEvent) => {
      if (ev.type === 'session_bound') rec.agentKnowsUntil = Date.now();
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
          if (finished) rec.agentKnowsUntil = Date.now();
          rec.wasRunning = nextSummary.isRunning;
          rec.wasPending = nextSummary.pendingPermissionCount;
          if (!rec.guest) this.lastActiveThreadId = rec.id;
          this.emit('threads_changed');
          this.scheduleSave();
        }
      }
    });

    this.threads.set(id, rec);
    return rec;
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
      live: rec.manager.liveLink,
      link: rec.guest ? undefined : linkTo(rec.manager),
    };
  }

  private summaryKey(s: ThreadSummary): string {
    return `${s.title}|${s.status}|${s.isRunning}|${s.messageCount}|${s.pendingPermissionCount}|${s.cwd}|${s.providerId}|${s.boundTabId ?? ''}|${s.live ? `${s.live.app}${s.live.listening}` : ''}|${s.link ?? ''}`;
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
      const snap = rec.manager.getSnapshot();
      const exported = rec.manager.exportState();
      const externalSessionId = exported.sessionId || snap.sessionId || null;
      rec.manager.dispose();
      this.threads.delete(threadId);
      this.onThreadDisposed?.(threadId);
      this.onThreadDeleted?.({
        threadId,
        providerId: snap.providerId,
        externalSessionId,
      });
    }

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

  getImportedSessionIndex(): Map<string, ImportedSessionIndexEntry> {
    const map = new Map<string, ImportedSessionIndexEntry>();
    for (const rec of this.threads.values()) {
      const exported = rec.manager.exportState();
      const entry: ImportedSessionIndexEntry = {
        threadId: rec.id,
        lastSyncedMtimeMs: rec.lastSyncedMtimeMs ?? rec.updatedAt,
      };
      if (exported.sessionId) {
        map.set(`${exported.providerId}:${exported.sessionId}`, entry);
      }
      // Also index by JSONL filename stem (handles forked Claude sessions where inner sessionId !== filename)
      if (rec.externalFilePath) {
        const stem = path.basename(rec.externalFilePath).replace(/\.jsonl$/i, '');
        if (stem) {
          map.set(`${exported.providerId}:${stem}`, entry);
        }
      }
    }
    return map;
  }

  importCliThread(transcript: ParsedCliTranscript, filePath: string): ThreadRecord {
    const existing = Array.from(this.threads.values()).find((r) => {
      if (r.externalFilePath && r.externalFilePath === filePath) return true;
      const st = r.manager.exportState();
      return st.providerId === transcript.providerId && st.sessionId === transcript.externalSessionId;
    });
    if (existing) {
      existing.externalFilePath = filePath;
      if (transcript.mtimeMs > (existing.lastSyncedMtimeMs ?? 0)) {
        existing.manager.syncExternalMessages(transcript.messages, transcript.title);
        existing.lastSyncedMtimeMs = transcript.mtimeMs;
        existing.updatedAt = Math.max(existing.updatedAt, transcript.updatedAt);
        existing.lastSummaryKey = this.summaryKey(this.buildSummary(existing));
        this.emit('threads_changed');
        this.scheduleSave();
      }
      return existing;
    }

    const id = `thr_cli_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`;
    const rec = this.attachThread({
      id,
      createdAt: transcript.createdAt,
      updatedAt: transcript.updatedAt,
      cwd: transcript.cwd || this.cwd,
      customTitle: null,
      boundTabId: null,
      source: 'cli',
      externalFilePath: filePath,
      lastSyncedMtimeMs: transcript.mtimeMs,
      restore: {
        providerId: transcript.providerId,
        sessionId: transcript.externalSessionId,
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

  syncThreadFromCli(threadId: string): boolean {
    const rec = this.threads.get(threadId);
    if (!rec) return false;
    const snap = rec.manager.getSnapshot();
    const live = Boolean(rec.manager.liveLink);
    if (snap.isRunning && !live) return false;

    const exported = rec.manager.exportState();
    const sessionId = exported.sessionId || snap.sessionId;
    if (!sessionId) return false;

    const filePath =
      (rec.externalFilePath && existsSync(rec.externalFilePath) ? rec.externalFilePath : null) ||
      resolveCliSessionFile(snap.providerId, sessionId, this.getEnvOverrides);
    if (!filePath) return false;

    try {
      const st = statSync(filePath);
      if (live ? st.mtimeMs === rec.lastSyncedMtimeMs : st.mtimeMs <= (rec.lastSyncedMtimeMs ?? 0) + 500) {
        return false;
      }
      const parsed = parseCliSessionTranscript(snap.providerId, filePath);
      if (!parsed) return false;
      rec.externalFilePath = filePath;
      rec.lastSyncedMtimeMs = parsed.mtimeMs;
      const changed = rec.manager.syncExternalMessages(parsed.messages, parsed.title);
      if (changed) {
        // An open chat moves up when its agent has finished, like any other.
        if (!live) rec.updatedAt = Math.max(rec.updatedAt, parsed.updatedAt);
        rec.lastSummaryKey = this.summaryKey(this.buildSummary(rec));
        this.emit('threads_changed');
        this.scheduleSave();
      }
      return changed;
    } catch {
      return false;
    }
  }

  /**
   * Call before a message. If somebody has gone on with the session elsewhere, such as in Web DevTools, the
   * agent here has an old memory of it: it starts again and reads all of it. Throws while that agent works.
   */
  catchUp(threadId: string): void {
    const rec = this.threads.get(threadId);
    if (!rec?.agentKnowsUntil || rec.guest || rec.manager.liveLink || rec.manager.getSnapshot().isRunning) return;
    const { providerId, sessionId } = rec.manager.exportState();
    const file = providerId && sessionId && resolveCliSessionFile(providerId, sessionId, this.getEnvOverrides);
    // Our own questions are older than the end of our last answer.
    const known = rec.agentKnowsUntil;
    if (!providerId || !file) return;
    const modified = statSync(file).mtimeMs;
    if (modified <= known) return;
    const parsed = parseCliSessionTranscript(providerId, file);
    if (!parsed?.messages.some((m) => m.role === 'user' && m.createdAt > known)) return;
    const last = parsed.messages.at(-1)!;
    const unfinished = last.role === 'user' || last.parts.at(-1)?.type === 'tool-call';
    if (unfinished && Date.now() - modified < 10 * 60_000) {
      throw new Error('The agent is still answering in this chat elsewhere, such as in Web DevTools. Wait until it is done.');
    }
    rec.manager.stopAgent();
    this.syncThreadFromCli(threadId);
  }

  /**
   * Follows the sessions that are open in Claude Code now. Reads the transcript of a chat only while
   * somebody looks at it, and once more when its agent has finished.
   */
  followLive(open: Map<string, OpenClaudeSession>, isListening: (sessionId: string) => boolean): string[] {
    const closed: string[] = [];
    for (const rec of this.threads.values()) {
      if (rec.guest) continue;
      const wasLive = rec.manager.liveLink !== null;
      const wasRunning = rec.wasRunning;
      const { providerId, sessionId } = rec.manager.exportState();
      if (providerId !== 'claude' || !sessionId) continue;
      const session = open.get(sessionId);
      if (!session && !wasLive) continue;

      const visible = rec.manager.listenerCount('event') > 1; // the first listener is this registry
      const finished = wasLive && wasRunning && !session?.busy;
      if (visible || finished) this.syncThreadFromCli(rec.id);
      const link = session ? { app: session.app, listening: isListening(sessionId) } : null;
      rec.manager.setLive(link, session?.busy ?? false);
      if (!session) closed.push(sessionId);
    }
    return closed;
  }

  /** The user's chats with their messages, for the search. Chats of websites stay out of it. */
  listForSearch(): Array<{ summary: ThreadSummary; sessionId: string | null; messages: ChatMessage[] }> {
    return Array.from(this.threads.values())
      .filter((rec) => !rec.guest)
      .map((rec) => {
        const { sessionId, messages } = rec.manager.exportState();
        return { summary: this.buildSummary(rec), sessionId, messages };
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
      rec.manager.dispose();
    }
    this.threads.clear();
    this.lastActiveThreadId = null;
    this.removeAllListeners();
  }
}
