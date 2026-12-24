import { randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * A chat has one owner: Vibeness or one Web DevTools. To move it, the owner offers it and the user pastes the
 * link into the other one, which claims it. The old owner finds the claim, also at its next start, and drops
 * the chat. The records are in `<vibeness home>/moves`; the session itself is never touched.
 */
export interface ChatMove {
  providerId: 'claude' | 'codex';
  sessionId: string;
  title: string | null;
  /** Where the harness keeps the login and the session. What is missing here must not be set. */
  env: Record<string, string>;
  /** The owner that offers it, and the one that has claimed it. */
  from: string;
  by?: string;
  /** Everybody who had it before `from`. One of them may not have run since. */
  past?: string[];
}

const LINK = /^vibeness:\/\/chat\/(claude|codex)\/([0-9a-zA-Z-]{8,64})$/;
/** Claims are kept, so that a link says it was used, and for owners that have not run since. */
const KEEP_MS = 90 * 24 * 60 * 60_000;

export function chatLink(providerId: string, sessionId: string): string | null {
  const link = `vibeness://chat/${providerId}/${sessionId}`;
  return LINK.test(link) ? link : null;
}

export function parseChatLink(text: string): Pick<ChatMove, 'providerId' | 'sessionId'> | null {
  const match = LINK.exec(text.trim());
  return match ? { providerId: match[1] as ChatMove['providerId'], sessionId: match[2] } : null;
}

/** Where the harnesses look for their files. Without the first two they use folders in HOME. */
const CONFIG_VARS = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME'];
const HOME_VARS = ['HOME', 'USERPROFILE', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME'];

/** Picks the folders of a login out of an environment, or out of a record that anybody may have written. */
export function loginFolders(env: Record<string, unknown>, names = [...CONFIG_VARS, ...HOME_VARS]): Record<string, string> {
  return Object.fromEntries(
    names.flatMap((name) => {
      const value = env[name];
      return typeof value === 'string' && path.isAbsolute(value) ? [[name, value]] : [];
    }),
  );
}

/** Where a harness with this login keeps its sessions. */
export function configFolder(providerId: string, login: Record<string, string>): string {
  const own = providerId === 'claude' ? login.CLAUDE_CONFIG_DIR : login.CODEX_HOME;
  return path.resolve(own || path.join(login.HOME || os.homedir(), providerId === 'claude' ? '.claude' : '.codex'));
}

/** The folders of the login a program uses by itself. */
export const ownLoginFolders = (): Record<string, string> => loginFolders(process.env, CONFIG_VARS);

/** The environment for an agent that goes on with a moved chat: its login, and no keys of another one. */
export function withLogin(base: NodeJS.ProcessEnv, login: Record<string, string>): NodeJS.ProcessEnv {
  const env = { ...base };
  for (const name of CONFIG_VARS) delete env[name];
  if (login.HOME || login.CLAUDE_CONFIG_DIR) {
    for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']) delete env[name];
  }
  if (login.HOME || login.CODEX_HOME) {
    for (const name of ['OPENAI_API_KEY', 'CODEX_API_KEY']) delete env[name];
  }
  return Object.assign(env, login);
}

export const vibenessHomeDir = (): string => process.env.VIBENESS_HOME || path.join(os.homedir(), '.vibeness');

export class ChatMoves {
  private readonly dir: string;
  private seen: { mtimeMs: number; claims: ChatMove[] } | null = null;

  constructor(vibenessHome = vibenessHomeDir()) {
    this.dir = path.join(vibenessHome, 'moves');
  }

  private file(chat: Pick<ChatMove, 'providerId' | 'sessionId'>, kind: 'offer' | 'claim'): string {
    // Ids become file names.
    if (!chatLink(chat.providerId, chat.sessionId)) throw new Error('This chat cannot be moved.');
    return path.join(this.dir, `${chat.providerId}-${chat.sessionId}.${kind}.json`);
  }

  private read(file: string): ChatMove | null {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      const chat = parseChatLink(`vibeness://chat/${raw.providerId}/${raw.sessionId}`);
      if (!chat || typeof raw.from !== 'string' || !path.basename(file).startsWith(`${chat.providerId}-${chat.sessionId}.`)) return null;
      return {
        ...chat,
        title: typeof raw.title === 'string' ? raw.title.replace(/\s+/g, ' ').trim().slice(0, 80) || null : null,
        env: loginFolders((raw.env ?? {}) as Record<string, unknown>),
        from: raw.from,
        by: typeof raw.by === 'string' ? raw.by : undefined,
        past: Array.isArray(raw.past) ? raw.past.filter((p) => typeof p === 'string') : undefined,
      };
    } catch {
      return null;
    }
  }

  private write(file: string, move: ChatMove): void {
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const tmp = path.join(this.dir, `.${randomUUID()}.tmp`);
    writeFileSync(tmp, JSON.stringify(move), { mode: 0o600 });
    renameSync(tmp, file);
  }

  offer(move: ChatMove): void {
    this.write(this.file(move, 'offer'), move);
  }

  /** The chat is gone, so its link must not work any more. */
  withdraw(chat: { providerId: string; sessionId: string }, from: string): void {
    const parsed = parseChatLink(`vibeness://chat/${chat.providerId}/${chat.sessionId}`);
    if (parsed && this.read(this.file(parsed, 'offer'))?.from === from) rmSync(this.file(parsed, 'offer'), { force: true });
  }

  isOffered(chat: { providerId: string; sessionId: string | null }, from: string): boolean {
    const parsed = parseChatLink(`vibeness://chat/${chat.providerId}/${chat.sessionId}`);
    return parsed !== null && this.read(this.file(parsed, 'offer'))?.from === from;
  }

  /** The offer behind a link. Throws with a reason for the user. */
  find(link: string): ChatMove {
    const chat = parseChatLink(link);
    if (!chat) throw new Error('This is not a link to a chat.');
    const offer = this.read(this.file(chat, 'offer'));
    if (offer) return offer;
    if (this.read(this.file(chat, 'claim'))) throw new Error('This chat was already moved. Copy a new link where it is now.');
    throw new Error('This chat is not on this computer. A chat of another host opens only on that host.');
  }

  /** Takes the chat over. Of two that try at the same time, one gets an error. */
  claim(move: ChatMove, by: string): void {
    const mine = path.join(this.dir, `.${randomUUID()}.tmp`);
    try {
      renameSync(this.file(move, 'offer'), mine);
    } catch {
      throw new Error('This chat was already moved. Copy a new link where it is now.');
    }
    const before = this.read(this.file(move, 'claim'));
    const past = [...(before?.past ?? []), ...(before ? [before.from] : [])].filter((p) => p !== by && p !== move.from);
    this.write(this.file(move, 'claim'), { ...move, by, past: [...new Set(past)] });
    rmSync(mine, { force: true });
    this.prune();
  }

  private prune(): void {
    for (const name of readdirSync(this.dir)) {
      const file = path.join(this.dir, name);
      const { mtimeMs = Date.now() } = statSync(file, { throwIfNoEntry: false }) ?? {};
      if (Date.now() - mtimeMs > KEEP_MS) rmSync(file, { force: true });
    }
  }

  /** Chats of this owner that somebody else has now. Cheap enough to ask every second. */
  claimedFrom(owner: string): ChatMove[] {
    const { mtimeMs } = statSync(this.dir, { throwIfNoEntry: false }) ?? {};
    if (mtimeMs === undefined) return [];
    if (this.seen?.mtimeMs !== mtimeMs) {
      const claims = readdirSync(this.dir)
        .filter((name) => name.endsWith('.claim.json'))
        .flatMap((name) => this.read(path.join(this.dir, name)) ?? []);
      this.seen = { mtimeMs, claims };
    }
    return this.seen.claims.filter((move) => move.by !== owner && (move.from === owner || move.past?.includes(owner)));
  }
}
