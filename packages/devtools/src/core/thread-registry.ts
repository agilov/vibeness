import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AcpSessionManager, type PersistedSessionState } from './acp-session.ts';
import { parseChatLink, readLinkedChat } from './chat-link.ts';
import type { ServerEvent, SlashCommandOption, ThreadSummary } from './types.ts';

interface PersistedThreadEntry {
  id: string;
  createdAt: number;
  updatedAt: number;
  customTitle: string | null;
  /** For a chat opened from a link: its own folder. */
  linkedCwd?: string;
  session: PersistedSessionState;
}

interface PersistedStore {
  version: 1;
  lastActiveThreadId: string | null;
  preferredProviderId?: string | null;
  cachedCommands: SlashCommandOption[];
  threads: PersistedThreadEntry[];
}

export interface ThreadRecord {
  id: string;
  createdAt: number;
  updatedAt: number;
  boundTabId: string | null;
  customTitle: string | null;
  manager: AcpSessionManager;
  linkedCwd?: string;
  lastSummaryKey: string;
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

export class ThreadRegistry extends EventEmitter {
  private readonly cwd: string;
  private readonly storePath: string;
  private readonly persistent: boolean;
  private disposed = false;
  private readonly getBaseMcpUrl: () => string | null;
  private readonly onThreadDisposed?: (threadId: string) => void;
  private threads = new Map<string, ThreadRecord>();
  private lastActiveThreadId: string | null = null;
  private preferredProviderId: string | null = process.env.VIBENESS_TEST_AGENT ? 'mock' : null;
  private cachedCommands: SlashCommandOption[] = [];
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(
    cwd: string,
    getBaseMcpUrl: () => string | null,
    onThreadDisposed?: (threadId: string) => void,
  ) {
    super();
    this.cwd = cwd;
    const storeDir = process.env.VIBENESS_WEB_STORE_DIR;
    this.storePath = path.join(storeDir || path.join(cwd, 'node_modules', '.vite'), 'vibeness-web-devtools-threads.json');
    // Tests share the project folder, so they keep chats only in a folder of their own.
    this.persistent = Boolean(storeDir) || !process.env.VIBENESS_TEST_AGENT;
    this.getBaseMcpUrl = getBaseMcpUrl;
    this.onThreadDisposed = onThreadDisposed;
    if (this.persistent) {
      this.loadFromDisk();
    }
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
      if (Array.isArray(parsed.cachedCommands)) {
        this.cachedCommands = parsed.cachedCommands.filter(
          (c): c is SlashCommandOption => Boolean(c && typeof c.name === 'string'),
        );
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
          customTitle: typeof entry.customTitle === 'string' ? entry.customTitle : null,
          boundTabId: null,
          linkedCwd: typeof entry.linkedCwd === 'string' ? entry.linkedCwd : undefined,
          restore: entry.session,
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
    if (!this.persistent) return;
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
          linkedCwd: rec.linkedCwd,
          session: { ...state, messages: slimMessages },
        });
      }

      const payload: PersistedStore = {
        version: 1,
        lastActiveThreadId: this.lastActiveThreadId,
        preferredProviderId: this.preferredProviderId,
        cachedCommands: this.cachedCommands,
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
    customTitle: string | null;
    boundTabId: string | null;
    fromThreadId?: string;
    linkedCwd?: string;
    restore?: PersistedSessionState;
  }): ThreadRecord {
    const { id } = params;
    const source =
      !params.restore
        ? (params.fromThreadId ? this.threads.get(params.fromThreadId) : undefined) ||
          (this.lastActiveThreadId ? this.threads.get(this.lastActiveThreadId) : undefined)
        : undefined;
    const inheritedProviderId =
      params.restore?.providerId ||
      (source ? source.manager.getSnapshot().providerId : undefined) ||
      this.preferredProviderId ||
      undefined;

    const manager = new AcpSessionManager(
      params.linkedCwd ?? this.cwd,
      inheritedProviderId,
      () => {
        const base = this.getBaseMcpUrl();
        if (!base) return null;
        const sep = base.includes('?') ? '&' : '?';
        return `${base}${sep}threadId=${encodeURIComponent(id)}`;
      },
      params.restore,
      params.linkedCwd !== undefined,
    );

    if (!params.restore && source) {
      // Inherit model & mode from the source thread so new chats feel consistent
      const snap = source.manager.getSnapshot();
      if (snap.model) void manager.setModel(snap.model);
      if (snap.mode) void manager.setMode(snap.mode);
    }
    if (this.cachedCommands.length > 0) {
      manager.seedAvailableCommands(this.cachedCommands);
    }

    const rec: ThreadRecord = {
      id,
      createdAt: params.createdAt,
      updatedAt: params.updatedAt,
      boundTabId: params.boundTabId,
      customTitle: params.customTitle,
      linkedCwd: params.linkedCwd,
      manager,
      lastSummaryKey: '',
    };
    rec.lastSummaryKey = this.summaryKey(this.buildSummary(rec));

    manager.on('event', (ev: ServerEvent) => {
      if (ev.type === 'status' && ev.data.availableCommands.length > 0) {
        this.cachedCommands = ev.data.availableCommands;
      } else if (ev.type === 'snapshot' && ev.data.availableCommands.length > 0) {
        this.cachedCommands = ev.data.availableCommands;
      }
      if (ev.type === 'session_bound' || ev.type === 'message_upsert') {
        this.scheduleSave();
      }
      if (ev.type === 'message_upsert' || ev.type === 'status' || ev.type === 'snapshot') {
        const nextSummary = this.buildSummary(rec);
        const nextKey = this.summaryKey(nextSummary);
        if (nextKey !== rec.lastSummaryKey) {
          rec.lastSummaryKey = nextKey;
          rec.updatedAt = Date.now();
          this.lastActiveThreadId = rec.id;
          this.emit('threads_changed');
          this.scheduleSave();
        }
      }
    });

    this.threads.set(id, rec);
    return rec;
  }

  /** Opens the chat of a link, or finds it if it is here already. Throws with a reason for the user. */
  openLink(text: string, boundTabId?: string): ThreadRecord {
    const link = parseChatLink(text);
    if (!link) throw new Error('This is not a link to a chat.');
    const known = [...this.threads.values()].find((rec) => {
      const { providerId, sessionId } = rec.manager.exportState();
      return providerId === link.providerId && sessionId === link.sessionId;
    });
    if (known) {
      this.catchUp(known.id);
      return known;
    }
    if (link.providerId !== 'claude' && link.providerId !== 'codex') {
      throw new Error('Only chats of Claude Code and Codex can be continued here.');
    }
    const chat = readLinkedChat(link.providerId, link.sessionId);
    if (!chat) throw new Error('This chat is not on this computer.');
    if (chat.busy) throw new Error('The agent is still answering in this chat. Paste the link again when it is done.');
    if (!existsSync(chat.cwd)) throw new Error(`The folder of this chat is gone: ${chat.cwd}`);
    const now = Date.now();
    const rec = this.attachThread({
      id: `thr_${now.toString(36)}_${randomUUID().slice(0, 6)}`,
      createdAt: now,
      updatedAt: now,
      customTitle: chat.title,
      boundTabId: boundTabId ?? null,
      linkedCwd: chat.cwd,
      restore: {
        providerId: chat.providerId,
        sessionId: chat.sessionId,
        sessionTitle: chat.title,
        model: null,
        mode: null,
        usage: null,
        messages: chat.messages,
      },
    });
    this.lastActiveThreadId = rec.id;
    this.emit('threads_changed');
    this.scheduleSave();
    return rec;
  }

  /**
   * A linked chat may go on in Vibeness and come back. Brings in what was said there; without that the
   * agent here would answer from an old memory of the session. Throws while the agent there is working.
   */
  catchUp(threadId: string): void {
    const rec = this.threads.get(threadId);
    if (!rec?.linkedCwd || rec.manager.getSnapshot().isRunning) return;
    const { providerId, sessionId, messages } = rec.manager.exportState();
    const chat = providerId && sessionId && readLinkedChat(providerId, sessionId);
    if (!chat) return;
    // Our own questions are older than our last answer.
    const seen = Math.max(0, ...messages.map((m) => m.finishedAt ?? m.createdAt));
    const first = chat.messages.findIndex((m) => m.role === 'user' && m.createdAt > seen);
    if (first === -1) return;
    if (chat.busy) throw new Error('The agent is still answering in this chat elsewhere. Wait until it is done.');
    rec.manager.addFromElsewhere(chat.messages.slice(first));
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
      updatedAt: rec.updatedAt,
      boundTabId: rec.boundTabId,
    };
  }

  private summaryKey(s: ThreadSummary): string {
    return `${s.title}|${s.status}|${s.isRunning}|${s.messageCount}|${s.pendingPermissionCount}|${s.boundTabId ?? ''}`;
  }

  createThread(opts?: {
    fromThreadId?: string;
    boundTabId?: string;
  }): ThreadRecord {
    const id = `thr_${Date.now().toString(36)}_${randomUUID().slice(0, 6)}`;
    const now = Date.now();
    const rec = this.attachThread({
      id,
      createdAt: now,
      updatedAt: now,
      customTitle: null,
      boundTabId: opts?.boundTabId ?? null,
      fromThreadId: opts?.fromThreadId,
    });
    this.lastActiveThreadId = id;
    this.emit('threads_changed');
    this.scheduleSave();
    return rec;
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
    const sorted = Array.from(this.threads.values()).sort((a, b) => b.updatedAt - a.updatedAt);
    if (sorted.length > 0) return sorted[0];
    return this.createThread();
  }

  setBoundTab(threadId: string, tabId: string): void {
    const rec = this.threads.get(threadId);
    if (!rec) return;
    this.lastActiveThreadId = rec.id;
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
    rec.updatedAt = Date.now();
    rec.lastSummaryKey = this.summaryKey(this.buildSummary(rec));
    this.emit('threads_changed');
    this.scheduleSave();
  }

  deleteThread(threadId: string): { nextThreadId: string } {
    const rec = this.threads.get(threadId);
    if (rec) {
      rec.manager.dispose();
      this.threads.delete(threadId);
      this.onThreadDisposed?.(threadId);
    }

    if (this.threads.size === 0) {
      const fresh = this.createThread();
      return { nextThreadId: fresh.id };
    }

    if (this.lastActiveThreadId === threadId) {
      const remaining = Array.from(this.threads.values()).sort(
        (a, b) => b.updatedAt - a.updatedAt,
      );
      this.lastActiveThreadId = remaining[0].id;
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

  listThreads(): ThreadSummary[] {
    return Array.from(this.threads.values())
      .map((rec) => this.buildSummary(rec))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  dispose(): void {
    // Called for the signal and again for the exit. A second save would write the emptied list.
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
