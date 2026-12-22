/**
 * Guest access: lets a website chat with the local agent and nothing else.
 *
 * A guest never reaches the HTTP API. It gets the three operations of `GuestConnection` and the
 * text of its own chat, so there is no list of forbidden routes to keep up to date.
 *
 * The site is not trusted with decisions: approvals are given in Vibeness only (see the `guest`
 * option of AcpSessionManager), because whoever can approve commands can run anything.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { GuestChatMessage, GuestChatState, GuestRequestOp } from '@vibeness/protocol';
import type { GuestAgentId, GuestTools, SiteMcp } from './guest-session.ts';
import type { ThreadRecord, ThreadRegistry } from './thread-registry.ts';
import type { ChatMessage, ServerEvent } from './types.ts';

const HOUR = 60 * 60_000;
/** How long a link that nobody has opened stays valid. */
export const LINK_TTL_MS = HOUR;
/** How long a connected site keeps its access. */
export const ACCESS_TTL_MS = 30 * 24 * HOUR;
const MAX_TEXT_LENGTH = 20_000;
const PUSH_INTERVAL_MS = 50;

export interface GuestGrant {
  id: string;
  /** The only website that may use this access, e.g. `https://example.com`. */
  origin: string;
  /** Project the link was made in. */
  workspace: string;
  tools: GuestTools;
  /** MCP servers allowed with `tools: 'mcp'` */
  mcpServers: string[];
  agent?: GuestAgentId;
  /** MCP server of the website, with `tools: 'site'` */
  siteMcp?: SiteMcp;
  profileId: string;
  secretHash: string;
  createdAt: number;
  expiresAt: number;
  /**
   * The browser that opened the link first; the link is useless to anyone else. Known by its key
   * alone: every tab connects with a `clientId` of its own.
   */
  client?: { pubKey: string; lastSeenAt: number };
  threadId?: string;
}

/** Returns the origin of a website address, or throws when it cannot be given access. */
export function normalizeGuestOrigin(input: string): string {
  const text = input.trim();
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    throw new Error('Enter the address of the website, for example https://example.com');
  }
  const local = /(^|\.)localhost$/.test(url.hostname) || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('The website must use https');
  }
  return url.origin;
}

const hash = (secret: string) => createHash('sha256').update(secret).digest('hex');

export class GuestStore {
  private readonly filePath: string;
  private grants: GuestGrant[] = [];

  constructor(readonly homeDir: string) {
    this.filePath = path.join(homeDir, 'daemon', 'guests.json');
    if (!existsSync(this.filePath)) return;
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as { grants?: GuestGrant[] };
      if (Array.isArray(parsed.grants)) this.grants = parsed.grants;
    } catch {
      // Unreadable file: nobody has access.
    }
  }

  save(): void {
    mkdirSync(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    const tmp = `${this.filePath}.tmp`;
    writeFileSync(tmp, JSON.stringify({ grants: this.grants }, null, 2), { mode: 0o600 });
    renameSync(tmp, this.filePath);
  }

  /** Grants that still work; expired ones are forgotten. */
  list(): GuestGrant[] {
    const now = Date.now();
    this.grants = this.grants.filter((g) => g.expiresAt > now);
    return this.grants;
  }

  get(id: string): GuestGrant | undefined {
    return this.list().find((g) => g.id === id);
  }

  create(input: Pick<GuestGrant, 'origin' | 'workspace' | 'profileId' | 'tools' | 'mcpServers' | 'agent' | 'siteMcp'>): {
    grant: GuestGrant;
    secret: string;
  } {
    const secret = randomBytes(24).toString('base64url');
    const now = Date.now();
    const grant: GuestGrant = {
      id: `guest_${randomBytes(8).toString('hex')}`,
      origin: normalizeGuestOrigin(input.origin),
      workspace: input.workspace,
      profileId: input.profileId,
      tools: input.tools,
      mcpServers: input.tools === 'mcp' ? input.mcpServers : [],
      agent: input.agent,
      siteMcp: input.siteMcp,
      secretHash: hash(secret),
      createdAt: now,
      expiresAt: now + LINK_TTL_MS,
    };
    this.grants.push(grant);
    this.save();
    return { grant, secret };
  }

  delete(id: string): boolean {
    const before = this.grants.length;
    this.grants = this.grants.filter((g) => g.id !== id);
    if (this.grants.length === before) return false;
    this.save();
    return true;
  }

  /**
   * Finds the grant of a client whose key was proven by the encrypted channel. The first client with
   * the secret of a link claims it. `origin` comes from the relay, not from the client.
   */
  authenticate(client: {
    pubKey: string;
    origin?: string;
    secret?: string;
  }): GuestGrant | { error: string } {
    const grants = this.list();
    let grant = grants.find((g) => g.client?.pubKey === client.pubKey);
    if (!grant && client.secret) {
      const given = Buffer.from(hash(client.secret));
      grant = grants.find((g) => timingSafeEqual(Buffer.from(g.secretHash), given));
      if (grant?.client) return { error: 'This link was already used. Create a new one in Vibeness.' };
    }
    if (!grant) return { error: 'This link is not valid any more. Create a new one in Vibeness.' };
    if (client.origin !== grant.origin) {
      return { error: `This link works only on ${grant.origin}.` };
    }
    const now = Date.now();
    if (!grant.client) grant.expiresAt = now + ACCESS_TTL_MS;
    grant.client = { pubKey: client.pubKey, lastSeenAt: now };
    this.save();
    return grant;
  }
}

/** What a site may see of a message: no tool input, no file contents, no paths. */
export function toGuestMessage(message: ChatMessage): GuestChatMessage {
  return {
    id: message.id,
    role: message.role,
    status: message.status ?? 'complete',
    parts: message.parts.flatMap((part): GuestChatMessage['parts'] => {
      if (part.type === 'text') return [{ type: 'text', text: part.text }];
      if (part.type === 'tool-call') {
        const status = part.isError ? 'error' : part.result === undefined ? 'running' : 'complete';
        return [{ type: 'tool', kind: part.kind ?? 'other', status }];
      }
      return [];
    }),
  };
}

export interface GuestConnection {
  handle(op: GuestRequestOp, text?: string): { ok: boolean; error?: string };
  close(): void;
}

export class GuestChats {
  readonly store: GuestStore;
  private readonly getRegistry: (profileId: string) => ThreadRegistry;
  private readonly revokeListeners = new Set<(grantId: string) => void>();

  constructor(store: GuestStore, getRegistry: (profileId: string) => ThreadRegistry) {
    this.store = store;
    this.getRegistry = getRegistry;
  }

  onRevoke(listener: (grantId: string) => void): () => void {
    this.revokeListeners.add(listener);
    return () => this.revokeListeners.delete(listener);
  }

  /** Ends the access at once and stops what the site has started. */
  revoke(id: string): boolean {
    const grant = this.store.get(id);
    if (!grant || !this.store.delete(id)) return false;
    for (const listener of this.revokeListeners) listener(id);
    this.findThread(grant)?.manager.cancel();
    return true;
  }

  private findThread(grant: GuestGrant): ThreadRecord | undefined {
    const thread = grant.threadId
      ? this.getRegistry(grant.profileId).findThread(grant.threadId)
      : undefined;
    return thread?.guest?.grantId === grant.id ? thread : undefined;
  }

  private createThread(grant: GuestGrant): ThreadRecord {
    const { agent, tools, mcpServers, siteMcp, workspace } = grant;
    // Without files the project is none of the site's business either: an empty folder stands in.
    const cwd = tools === 'project' ? workspace : path.join(this.store.homeDir, 'guests', grant.id);
    if (tools !== 'project') mkdirSync(cwd, { recursive: true, mode: 0o700 });
    const thread = this.getRegistry(grant.profileId).createThread({
      cwd,
      guest: { grantId: grant.id, origin: grant.origin, limits: { agent, tools, mcpServers, siteMcp, workspace } },
    });
    grant.threadId = thread.id;
    this.store.save();
    return thread;
  }

  /** Connects one authenticated client; `push` receives the whole chat first, then only changes. */
  connect(grantId: string, push: (state: GuestChatState) => void): GuestConnection {
    let detach = () => {};
    let timer: ReturnType<typeof setTimeout> | null = null;
    let full = true;
    const changed = new Map<string, ChatMessage>();

    const flush = () => {
      timer = null;
      const grant = this.store.get(grantId);
      if (!grant) return;
      const snap = this.findThread(grant)?.manager.getSnapshot();
      const messages = full ? (snap?.messages ?? []) : [...changed.values()];
      push({
        full,
        status: !snap
          ? 'idle'
          : snap.pendingPermissions.length > 0
            ? 'waiting_approval'
            : snap.isRunning
              ? 'running'
              : snap.status === 'error'
                ? 'error'
                : 'idle',
        messages: messages.map(toGuestMessage),
      });
      full = false;
      changed.clear();
    };
    const schedule = () => {
      timer ??= setTimeout(flush, PUSH_INTERVAL_MS);
    };
    const attach = (thread: ThreadRecord | undefined) => {
      detach();
      detach = () => {};
      full = true;
      if (thread) {
        const onEvent = (ev: ServerEvent) => {
          if (ev.type === 'message_upsert') changed.set(ev.data.id, ev.data);
          else if (ev.type === 'snapshot') full = true;
          schedule();
        };
        thread.manager.on('event', onEvent);
        detach = () => thread.manager.off('event', onEvent);
      }
      schedule();
    };

    const grant = this.store.get(grantId);
    attach(grant && this.findThread(grant));

    return {
      handle: (op, text) => {
        const current = this.store.get(grantId);
        if (!current) return { ok: false, error: 'Access has ended' };
        let thread = this.findThread(current);
        if (op === 'stop') {
          thread?.manager.cancel();
          return { ok: true };
        }
        if (op === 'reset') {
          thread?.manager.cancel();
          current.threadId = undefined;
          this.store.save();
          attach(undefined);
          return { ok: true };
        }
        if (op !== 'send') return { ok: false, error: 'Unknown operation' };

        const prompt = typeof text === 'string' ? text.trim() : '';
        if (!prompt) return { ok: false, error: 'The message is empty' };
        if (prompt.length > MAX_TEXT_LENGTH) return { ok: false, error: 'The message is too long' };
        // Commands of the user may carry their own permissions.
        if (prompt.startsWith('/')) return { ok: false, error: 'Commands are not available here' };
        if (thread?.manager.getSnapshot().isRunning) {
          return { ok: false, error: 'The agent is still answering' };
        }
        if (!thread) {
          thread = this.createThread(current);
          attach(thread);
        }
        // `@path` would attach a file without asking; a zero-width space keeps it plain text.
        void thread.manager.sendMessage(prompt.replace(/@/g, '@\u200b'));
        return { ok: true };
      },
      close: () => {
        detach();
        if (timer) clearTimeout(timer);
      },
    };
  }
}
