import type { Cloud } from './cloud.ts';
import type { Identity } from './identity.ts';
import { isNewer } from '../program/releases.ts';
import { dial, type Address } from './dial.ts';
import { isRecord } from './untrusted.ts';
import { Asking, greet, Session, type Pipe, type Welcome } from './wire.ts';

/**
 * What a desktop and a server say to each other once they are of the same kind. Another number, and only the release goes over.
 *
 *   device   {begin: profiles}  {id, call, action, args, profile}  {id, file}  {follow, name, args, profile}  {unfollow}  {ping}  {leave}
 *   host     {ready}  {state, value}  {gone}  {part, data}  {id, ok}  {id, error}  {pong}
 *
 * A file comes as the data of its answer.
 */
export const TALK = 2;

export interface LinkState {
  /** `outdated`: it is there, and speaks in another way. `pairing`: both show `code`, and somebody has to look whether it is the same. */
  state: 'connecting' | 'pairing' | 'online' | 'offline' | 'refused' | 'outdated';
  why: string | null;
  code: string | null;
  version: string | null;
  platform: string | null;
  /** What runs there is newer than this. */
  newer: boolean;
  /** This version on its way there: how much of it, in percent, or why not. */
  update: { part: number } | { error: string } | null;
}

export interface LinkOptions {
  address: Address;
  identity: Identity;
  cloud: Cloud | null;
  /** Of the pairing link, until the host has let us in once. */
  secret(): string | undefined;
  /** Without a link, until both sides have said yes. */
  asks: boolean;
  /** How this computer calls itself. */
  name: string;
  version: string;
  profiles(): unknown;
  /** This release as one file: its first line and the whole. */
  release(): Promise<{ head: string; file: Buffer }>;
  on: {
    change(): void;
    /** It greets, and says again all that it has. */
    fresh(): void;
    /** It has let us in. */
    met(name: string): void;
    said(value: Record<string, unknown>): void;
    begun(): void;
  };
}

interface Call {
  value: Record<string, unknown>;
  line?: number;
  sent: boolean;
  resolve(value: unknown, data: Buffer | null): void;
  reject(error: Error): void;
  timer?: ReturnType<typeof setTimeout>;
}
interface Followed {
  name: string;
  args: unknown;
  profile: string;
  on(data: unknown): void;
  again(): void;
}

const RETRY_MS = { first: 500, most: 30_000 };
/** So long a call waits for a host that is not there, and for the answer when the host was lost before it. */
const WAITS_MS = 8_000;
/** Less than a host remembers what it has answered. */
const LOST_MS = 25_000;
const SILENT_MS = 10_000;
const ANSWERS_WITHIN_MS = 12_000;
/** One that is lost sooner than this after it came is not tried again at once. */
const STEADY_MS = 5_000;
const SOON_MS = 3_000;
const IDLE_MS = 5 * 60_000;
const PART = 1_000_000;
/** A release is large, and whoever works there should not notice it. */
const RELEASE_LINE = 0xffff;
/** So much a host may say in ten seconds. The longest journals are far smaller. */
const MOST_LETTERS = { count: 256 * 1024 * 1024, in: 10_000 };

/** The connection to one host. It comes back by itself, and what was asked in between is asked again, under the same number. */
export class Link {
  now: LinkState = { state: 'connecting', why: null, code: null, version: null, platform: null, newer: false, update: null };
  private way: Pipe | null = null;
  private session: Session | null = null;
  private retryMs = RETRY_MS.first;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private readonly timer: ReturnType<typeof setInterval>;
  private heardAt = 0;
  private count = 0;
  private readonly calls = new Map<number, Call>();
  private readonly releaseCalls = new Map<number, Call>();
  private readonly followed = new Map<number, Followed>();
  private isClosed = false;

  constructor(private readonly options: LinkOptions) {
    this.timer = setInterval(() => this.look(), 5_000);
    this.timer.unref?.();
  }

  private set(change: Partial<LinkState>): void {
    this.now = { ...this.now, ...change };
    this.options.on.change();
  }

  connect(): void {
    clearTimeout(this.retry);
    if (this.isClosed || this.way) return;
    const { address, cloud, identity, name } = this.options;
    this.isPaired = this.isTrusted = false;
    const asking = this.options.asks ? Asking.begin() : null;
    const greeting = greet(identity.seal, address, { name, secret: this.options.secret(), ...(asking && { asks: asking.asks }) });
    try {
      const way = dial(address, cloud, {
        ready: () => {
          way.send(greeting.first);
          // The relay may still take one for present that is not.
          this.late = setTimeout(() => this.way === way && !this.session && this.ended('It does not answer'), ANSWERS_WITHIN_MS);
        },
        bytes: (bytes) => {
          if (this.way !== way) return;
          if (this.session) {
            this.weigh(bytes);
            this.session.hear(bytes);
            this.heardAt = Date.now();
            return;
          }
          const { answer, sealed } = greeting.answered(bytes);
          if ('refused' in answer) return answer.later && !asking ? this.ended(String(answer.refused).slice(0, 300)) : this.refused(answer.refused);
          const session: Session = new Session(sealed, way, asking !== null, (value, data) => this.session === session && this.said(value, data));
          this.session = session;
          this.heardAt = Date.now();
          if (!asking) return this.welcomed(answer);
          if (typeof answer.asked !== 'string') throw new Error('It has not understood');
          session.say({ asks: asking.half });
          this.welcome = answer;
          this.set({ state: 'pairing', why: null, code: Asking.code(sealed.hash, asking.half, answer.asked) });
        },
        waits: () => this.set({ state: 'offline', why: 'The server is not connected to Vibeness Cloud' }),
        end: (why) => this.way === way && this.ended(why),
      });
      this.way = way;
    } catch (error) {
      this.ended(messageOf(error));
    }
  }

  /** At once, because somebody wants something, and also after a refusal. */
  hurry(): void {
    this.retryMs = RETRY_MS.first;
    if (this.now.state === 'refused') this.set({ state: 'connecting', why: null });
    if (this.now.update && 'error' in this.now.update) {
      this.changes = 0;
      this.set({ update: null });
      if (this.session) return void this.bring(true);
    }
    this.connect();
  }

  private refused(reason: unknown): void {
    const why = String(reason).slice(0, 300);
    this.drop();
    this.set({ state: 'refused', why, code: null });
    for (const id of [...this.calls.keys()]) this.settle(this.calls, id, new Error(why));
  }

  /** Of a host that has not said yes yet, or that nobody here has said yes to. */
  private welcome: Welcome | null = null;
  private isPaired = false;
  private isTrusted = false;
  /** Somebody has seen the same code on both. */
  trust(): void {
    this.isTrusted = true;
    this.pair();
  }
  private pair(): void {
    const { welcome } = this;
    if (!welcome || !this.isPaired || !this.isTrusted) return;
    this.welcome = null;
    this.options.asks = false;
    this.session?.trust();
    this.set({ state: 'connecting', code: null });
    this.welcomed(welcome);
  }

  private welcomed(message: Welcome): void {
    const session = this.session!;
    const [version, talk] = [String(message.version).slice(0, 100), Number(message.talk)];
    const newer = isNewer(version, this.options.version);
    const isOlder = isNewer(this.options.version, version);
    if (!isOlder || version !== this.now.version) this.changes = 0;
    this.set({ version, platform: String(message.platform).slice(0, 50), newer, ...((!isOlder || version !== this.now.version) && { update: null }) });
    this.options.on.fresh();
    if (talk === TALK) session.say({ begin: this.options.profiles() });
    else {
      // It has to hear something to know that we are not somebody who repeats an old greeting.
      session.say({ ping: 0 });
      this.set({ state: 'outdated', why: newer ? 'It runs a newer version. Update Vibeness on this computer' : 'It runs an older version' });
      this.options.on.met(message.name);
      this.retryMs = RETRY_MS.first;
    }
    this.met = () => this.options.on.met(message.name);
    if (isOlder) void this.bring();
  }
  private met = () => {};

  private lately = { letters: 0, since: 0 };
  private weigh(bytes: Uint8Array): void {
    if (Date.now() - this.lately.since > MOST_LETTERS.in) this.lately = { letters: 0, since: Date.now() };
    if ((this.lately.letters += bytes.length) > MOST_LETTERS.count) throw new Error('too much at once');
  }

  private said(value: unknown, data: Buffer | null): void {
    if (!isRecord(value)) throw new Error('not a message');
    if (value.refused !== undefined) return this.refused(value.refused);
    if (this.options.asks) {
      if (value.paired !== true) throw new Error('nothing was agreed yet');
      this.isPaired = true;
      return this.pair();
    }
    if (typeof value.id === 'number') {
      const answer = 'error' in value ? new Error(String(value.error).slice(0, 2_000)) : { ok: value.ok, data };
      if (!this.settle(this.releaseCalls, value.id, answer)) this.settle(this.calls, value.id, answer);
    } else if (value.part !== undefined) this.followed.get(Number(value.part))?.on(value.data);
    else if (value.ready === true) this.begin();
    else this.options.on.said(value);
  }

  private onlineAt = 0;
  private begin(): void {
    this.onlineAt = Date.now();
    this.met();
    this.set({ state: 'online', why: null });
    this.options.on.begun();
    for (const [, call] of this.calls) this.send(call);
    for (const [, part] of this.followed) part.again();
  }

  private settle(calls: Map<number, Call>, id: number, answer: Error | { ok: unknown; data: Buffer | null }): boolean {
    const call = calls.get(id);
    if (!call) return false;
    calls.delete(id);
    clearTimeout(call.timer);
    if (answer instanceof Error) call.reject(answer);
    else call.resolve(answer.ok, answer.data);
    return true;
  }

  private late: ReturnType<typeof setTimeout> | undefined;
  private drop(): void {
    clearTimeout(this.late);
    const { way, session } = this;
    this.way = null;
    this.session = null;
    session?.close();
    way?.close();
    for (const id of [...this.releaseCalls.keys()]) this.settle(this.releaseCalls, id, new Error('The connection was lost'));
    for (const [id, call] of this.calls) {
      if (!call.sent || call.timer) continue;
      call.timer = setTimeout(() => this.settle(this.calls, id, new Error('The host was lost before it could answer. Look whether it has arrived there before you do it again')), LOST_MS);
    }
  }

  private ended(why: string): void {
    const wasThere = this.now.state === 'online';
    this.drop();
    if (this.isClosed) return;
    // Another try would show another code, and nobody may be looking any more.
    if (this.options.asks && this.now.state !== 'offline') return this.set({ state: 'refused', why, code: null });
    // The first try after a loss is quick: a core that is being changed is back at once.
    this.set(wasThere ? { state: 'connecting', why } : { state: 'offline', why });
    clearTimeout(this.retry);
    const isSteady = wasThere && Date.now() - this.onlineAt > STEADY_MS;
    if (isSteady) this.retryMs = RETRY_MS.first;
    // One that was there gets its chance while whoever asked something still waits.
    this.retry = setTimeout(() => this.connect(), isSteady ? 100 : wasThere ? Math.min(this.retryMs, SOON_MS) : this.retryMs);
    if (!isSteady) this.retryMs = Math.min(RETRY_MS.most, this.retryMs * 1.7);
  }

  /** What was dropped on the way shows with the next message, so there has to be one. */
  private look(): void {
    if (!this.session || this.options.asks) return;
    const silent = Date.now() - this.heardAt;
    const waits = this.calls.size > 0 || this.releaseCalls.size > 0;
    if (silent > (waits ? 3 * SILENT_MS : IDLE_MS + 3 * SILENT_MS)) this.ended('It does not answer any more');
    else if (silent > (waits ? SILENT_MS : IDLE_MS)) this.session.say({ ping: 1 });
  }

  private send(call: Call): void {
    clearTimeout(call.timer);
    call.timer = undefined;
    call.sent = true;
    try {
      this.session?.say(call.value, { line: call.line });
    } catch (error) {
      this.settle(this.calls, call.value.id as number, error as Error);
    }
  }

  /** `value` has a number of its own for the host, so it is done once however often it is sent. `line`: see `Session`. */
  async ask(value: Record<string, unknown>, name: string, line?: number): Promise<unknown> {
    return (await this.askFile(value, name, line)).ok;
  }
  askFile(value: Record<string, unknown>, name: string, line?: number): Promise<{ ok: unknown; data: Buffer | null }> {
    if (this.options.asks || this.now.state === 'refused' || this.now.state === 'outdated') return Promise.reject(new Error(`${name} cannot be used now: ${this.now.why ?? 'It is not paired yet'}`));
    return new Promise((resolve, reject) => {
      const id = ++this.count;
      const call: Call = { value: { ...value, id }, line, sent: false, resolve: (ok, data) => resolve({ ok, data }), reject };
      this.calls.set(id, call);
      if (this.now.state === 'online') return this.send(call);
      call.timer = setTimeout(() => this.settle(this.calls, id, new Error(`${name} is not connected${this.now.why ? `: ${this.now.why}` : ''}`)), WAITS_MS);
      this.hurry();
    });
  }

  /** `again`: the connection is another one, and whoever follows says from where. */
  follow(name: string, args: unknown, profile: string, on: (data: unknown) => void, again: () => void): () => void {
    const part = ++this.count;
    this.followed.set(part, { name, args, profile, on, again });
    if (this.now.state === 'online') this.session?.say({ follow: part, name, args, profile });
    return () => {
      this.followed.delete(part);
      if (this.now.state === 'online') this.session?.say({ unfollow: part });
    };
  }

  // ── Bringing it to this version ──

  private release(call: Record<string, unknown>, data?: Uint8Array): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.session) return reject(new Error('The connection was lost'));
      const id = ++this.count;
      this.releaseCalls.set(id, { value: call, sent: true, resolve, reject });
      this.session.say({ ...call, id }, { data, line: RELEASE_LINE });
    });
  }

  private isBringing = false;
  /** How often it was told to change and came back as it was. */
  private changes = 0;
  private async bring(again?: true): Promise<void> {
    if (this.isBringing || (this.now.update && 'error' in this.now.update)) return;
    const { session } = this;
    this.isBringing = true;
    try {
      this.set({ update: { part: 0 } });
      const { head, file } = await this.options.release();
      const { need } = await this.release({ release: 'offer', head, again });
      for (let at = 0; need && at < file.length; at += PART) {
        await this.release({ release: 'part' }, file.subarray(at, at + PART));
        this.set({ update: { part: Math.min(100, Math.floor(((at + PART) / file.length) * 100)) } });
      }
      if (++this.changes > 2) throw new Error('It was told to change to this version and came back with its own');
      // It answers only if it stays as it is.
      await this.release({ release: 'use' }).catch((error) => {
        throw new Error(this.session === session ? `It did not start there: ${messageOf(error)}` : messageOf(error));
      });
    } catch (error) {
      // Lost: perhaps because it is changing. The next greeting says which version it is.
      this.set({ update: this.session === session && session ? { error: messageOf(error) } : null });
    } finally {
      this.isBringing = false;
      if (this.session !== session && this.session && this.now.version && isNewer(this.options.version, this.now.version)) void this.bring();
    }
  }

  /** Whatever it is doing, it begins anew now. */
  again(): void {
    this.drop();
    this.retryMs = RETRY_MS.first;
    this.set({ state: 'connecting', why: null });
    this.connect();
  }

  leave(): void {
    if (this.now.state === 'online') this.session?.say({ leave: true });
  }

  /** `quietly`: without a word to whoever waits for an answer. */
  close(quietly = false): void {
    this.isClosed = true;
    clearInterval(this.timer);
    clearTimeout(this.retry);
    this.drop();
    if (quietly) for (const { timer } of this.calls.values()) clearTimeout(timer);
    else for (const id of [...this.calls.keys()]) this.settle(this.calls, id, new Error('The host was removed'));
    this.followed.clear();
  }
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
