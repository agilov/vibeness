/**
 * The account at Vibeness Cloud: a relay, and a list of the computers that belong together. It knows their names and when they are
 * there. What they say to each other it cannot read, and whom a host lets in only the host decides.
 *
 * There is no password and no token here: this computer signs what it asks for.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cell, type Cell } from '../kernel/cell.ts';
import { isKey, isNode, signed, type Identity } from './identity.ts';
import { isRecord } from './untrusted.ts';

/** A host of the same account. */
export interface CloudServer {
  node: string;
  name: string;
  platform: string;
  online: boolean;
  /** As the cloud says it. Whether it is true shows the number that both computers show. */
  key: string;
}

export interface CloudState {
  /** The email of the account. */
  account: string | null;
  /** To be confirmed in a browser, with the code that has to be the same there. */
  pending: { code: string; url: string } | null;
  error: string | null;
  servers: CloudServer[];
}

interface Kept {
  origin: string;
  email: string;
}

export interface CloudOptions {
  folder: string;
  identity: Identity;
  /** `server`: others can connect to it, and it to nobody. */
  kind: 'app' | 'server';
  name: string;
  /** It is in an account now, or in none any more. */
  onChange(isIn: boolean): void;
}

const ANSWERS_WITHIN_MS = 15_000;
const LOOKS_EVERY_MS = 2_000;
const MOST_SERVERS = 200;
const line = (value: unknown, most = 100) => String(value ?? '').replace(/[\p{C}]/gu, ' ').trim().slice(0, most);

export class CloudError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export class Cloud {
  readonly state: Cell<CloudState> = cell<CloudState>({ account: null, pending: null, error: null, servers: [] });
  readonly origin = (process.env.VIBENESS_CLOUD_URL ?? 'https://cloud.vibeness.app').replace(/\/+$/, '');
  /** By how much the clock there is ahead. What is signed is worth something only for two minutes. */
  private ahead = 0;
  /** A new number for every sign-in: an older one that still waits ends. */
  private attempt = 0;

  constructor(private readonly options: CloudOptions) {
    try {
      if (!existsSync(this.file)) return;
      const { origin, email } = JSON.parse(readFileSync(this.file, 'utf8')) as Kept;
      if (origin === this.origin) this.set({ account: line(email) });
    } catch {
      // It can sign in again.
    }
  }

  private get file(): string {
    return path.join(this.options.folder, 'cloud.json');
  }
  private set(change: Partial<CloudState>): void {
    this.state.set({ ...this.state.get(), ...change });
  }
  get isIn(): boolean {
    return this.state.get().account !== null;
  }

  // ── What is asked of it ──

  private authorization(method: string, url: URL, body: string): string {
    const time = Date.now() + this.ahead;
    const what = `vibeness cloud\n${method} ${url.host}${url.pathname}${url.search}\n${time}\n${createHash('sha256').update(body).digest('base64url')}`;
    return `Vibeness ${this.options.identity.sign.key}.${time}.${signed(this.options.identity, what)}`;
  }

  private async ask(method: string, at: string, value?: object, again = true): Promise<Record<string, unknown>> {
    const url = new URL(`${this.origin}/api/device${at}`);
    const body = value ? JSON.stringify(value) : '';
    const response = await fetch(url, { method, body: body || undefined, headers: { authorization: this.authorization(method, url, body), ...(body && { 'content-type': 'application/json' }) }, signal: AbortSignal.timeout(ANSWERS_WITHIN_MS) }).catch(() => {
      throw new CloudError('away', 'Vibeness Cloud does not answer. Is there a connection to the internet?');
    });
    const answer: unknown = await response.json().catch(() => null);
    if (response.ok && isRecord(answer)) return answer;
    const { code, message, now } = (isRecord(answer) && isRecord(answer.error) ? answer.error : {}) as { code?: string; message?: string; now?: number };
    if (code === 'clock' && again) {
      this.setClock(now);
      return this.ask(method, at, value, false);
    }
    throw new CloudError(String(code ?? response.status), line(message, 300) || `Vibeness Cloud has answered with ${response.status}`);
  }

  setClock(now: unknown): void {
    if (typeof now === 'number' && Number.isFinite(now)) this.ahead = now - Date.now();
  }

  /** To the relay. */
  socket(at: string): WebSocket {
    const url = new URL(`${this.origin}${at}`);
    const headers = { authorization: this.authorization('GET', url, '') };
    url.protocol = url.protocol === 'http:' ? 'ws:' : 'wss:';
    return new WebSocket(url, { headers } as never);
  }

  // ── Signing in and out ──

  async signIn(): Promise<void> {
    const attempt = ++this.attempt;
    this.set({ pending: null, error: null });
    const { identity, kind, name } = this.options;
    const { code, url } = await this.ask('POST', '/link', { kind, name: line(name, 60) || 'A computer', platform: `${process.platform}/${process.arch}`, seal: identity.seal.key });
    if (attempt !== this.attempt) return;
    // It is opened in a browser, so it may lead nowhere else.
    if (typeof code !== 'string' || typeof url !== 'string' || new URL(url).origin !== new URL(this.origin).origin) throw new CloudError('nonsense', 'Vibeness Cloud has answered something else');
    this.set({ pending: { code: line(code, 20), url } });
    void this.wait(attempt);
  }

  private async wait(attempt: number): Promise<void> {
    while (attempt === this.attempt) {
      await new Promise((r) => setTimeout(r, LOOKS_EVERY_MS));
      if (attempt !== this.attempt) return;
      let status: unknown;
      let email: unknown;
      try {
        ({ status, email } = await this.ask('GET', '/link'));
      } catch {
        // Without a connection for a moment. The link ends by itself after a while, and then there is an answer.
        continue;
      }
      if (attempt !== this.attempt || status === 'pending') continue;
      if (status !== 'approved') return this.set({ pending: null, error: status === 'denied' ? 'This computer was not let in' : 'Nobody has confirmed it in time' });
      const kept: Kept = { origin: this.origin, email: line(email) };
      mkdirSync(this.options.folder, { recursive: true });
      writeFileSync(`${this.file}.tmp`, JSON.stringify(kept), { mode: 0o600 });
      renameSync(`${this.file}.tmp`, this.file);
      this.set({ account: kept.email, pending: null });
      this.options.onChange(true);
      return void this.look();
    }
  }

  cancel(): void {
    this.attempt++;
    this.set({ pending: null, error: null });
  }

  /** Without a connection it stays in the list of the account, where it can be removed. */
  async signOut(): Promise<void> {
    this.cancel();
    if (!this.isIn) return;
    await this.ask('DELETE', '/me').catch(() => {});
    this.leave(null);
  }

  /** Somebody has removed this computer there. */
  leave(why: string | null): void {
    if (!this.isIn) return;
    rmSync(this.file, { force: true });
    this.set({ account: null, servers: [], error: why });
    this.options.onChange(false);
  }

  /** Lets a server into the account that shows this code. Only a server: a computer that can reach others needs a person. */
  async allow(code: string): Promise<void> {
    await this.ask('POST', '/allow', { code });
  }

  /** Which hosts there are. */
  async look(): Promise<void> {
    if (!this.isIn || this.options.kind !== 'app') return;
    try {
      const { servers } = await this.ask('GET', '/servers');
      this.set({ servers: (Array.isArray(servers) ? servers : []).slice(0, MOST_SERVERS).flatMap((s: unknown) => (isRecord(s) && isNode(s.node) && isKey(s.key) ? [{ node: s.node, key: s.key, name: line(s.name, 60) || 'A server', platform: line(s.platform, 40), online: s.online === true }] : [])), error: null });
    } catch (error) {
      if (error instanceof CloudError && error.code === 'unknown') this.leave('This computer was removed from the account');
      else this.set({ error: (error as Error).message });
    }
  }

  close(): void {
    this.attempt++;
  }
}
