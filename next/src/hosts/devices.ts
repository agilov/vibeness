import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CoreApi } from '../sdk/internal.ts';
import type { Cloud } from './cloud.ts';
import { checkUrl } from './dial.ts';
import { takeDirect, type Socket } from './direct.ts';
import type { Identity } from './identity.ts';
import { linkText } from './pairing.ts';
import { ReleaseInbox } from './receive.ts';
import { serveAt, type Taken } from './relay.ts';
import { Asking, greeted, Session, WIRE, type Answer, type Hello, type Pipe, type ReleaseCall } from './wire.ts';

export interface ServeOptions {
  /** What the desktop shows until its user gives it another name. */
  name: string;
  /** Under which address from outside this computer is reached, if not through the cloud alone. */
  direct?: string;
}

/** A computer that may do here whatever its user could do in a terminal. */
export interface Device {
  id: string;
  name: string;
  /** Its public key. */
  key: string;
  pairedAt: number;
  seenAt: number;
}

interface Kept {
  devices: Device[];
  /** Links that nobody has used yet, without their secrets. */
  links: Array<{ hash: string; until: number }>;
}

export interface SayOptions {
  data?: Uint8Array | null;
  line?: number;
}
/** What a device that was let in talks to. */
export interface Host {
  version: string;
  talk: number;
  releases: CoreApi['releases'];
  open(device: Device, say: (value: unknown, options?: SayOptions) => void): { hear(value: any): void; close(): void };
}

/** Somebody without a link, whose number is shown in the terminal of the server. */
export interface Ask {
  id: string;
  name: string;
  code: string;
}

interface Guest {
  pipe: Pipe;
  key: string;
  hello: { name: string; link: string | null; asks: string | null };
  asked: string;
  hash: Buffer;
  session: Session;
  inbox: ReleaseInbox;
  /** Once it has said something: before that, it could be somebody who repeats what they have heard. */
  device: Device | null;
  ask: Ask | null;
  talk: { hear(value: any): void; close(): void } | null;
  late: ReturnType<typeof setTimeout>;
}

const LINK_FOR_MS = 10 * 60_000;
const HELLO_WITHIN_MS = 15_000;
const ANSWERED_WITHIN_MS = 3 * 60_000;
/** The command in the terminal asks every second whether there is somebody. */
const ASKED_FOR_MS = 5_000;
const MOST_GUESTS = 32;
/** Every one is a guess for somebody in between, see `Asking`. */
const MOST_ASKS = 3;
/** Direct connections that have not said yet who they are. */
const MOST_UNKNOWN = 16;
const MOST_DEVICES = 100;
const hashOf = (secret: string) => createHash('sha256').update(secret).digest('hex');
const isSame = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const nameOf = (value: unknown) => String(value ?? '').replace(/[\p{C}]/gu, '').trim().slice(0, 100) || 'A computer';
const TOO_MANY = 'Too many devices are connected';
const NOT_ALLOWED = 'This device may not connect. Pair it anew';

/** Who may come in from outside, on a server. */
export class Devices {
  private kept: Kept = { devices: [], links: [] };
  private relay: ReturnType<typeof serveAt> | null = null;
  private readonly guests = new Set<Guest>();
  /** And whether it is somebody who may be here. */
  private readonly sockets = new Map<Socket, boolean>();
  private readonly file: string;
  private readonly direct: string | null;
  private asksUntil = 0;
  private asksLeft = 0;
  private isClosed = false;

  constructor(private readonly folder: string, private readonly options: ServeOptions & { address: string }, private readonly identity: Identity, private readonly cloud: Cloud, private readonly host: Host) {
    this.file = path.join(folder, 'devices.json');
    this.direct = options.direct ? checkUrl(options.direct) : null;
  }

  open(): void {
    rmSync(this.incoming, { recursive: true, force: true });
    if (existsSync(this.file)) {
      // Whoever is in a damaged list is unknown, so nobody comes in until somebody looks at it.
      const kept = JSON.parse(readFileSync(this.file, 'utf8')) as Kept;
      if (!Array.isArray(kept.devices) || !Array.isArray(kept.links)) throw new Error(`${this.file} is damaged`);
      this.kept = kept;
    }
    this.reach();
  }

  /** At the relay as long as this computer is in an account. */
  reach(): void {
    if (this.isClosed || this.cloud.isIn === (this.relay !== null)) return;
    if (this.cloud.isIn) this.relay = serveAt(this.cloud, (pipe) => this.take(pipe), (state) => console.log(state));
    else {
      void this.relay?.close();
      this.relay = null;
    }
  }

  private get incoming(): string {
    return path.join(this.folder, 'incoming');
  }

  private save(change: Partial<Kept>): void {
    this.kept = { ...this.kept, ...change };
    mkdirSync(this.folder, { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.kept, null, 2), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
  }

  /** For one device, once, and not for long. The secret is told here and never again. */
  link(by?: 'direct' | 'cloud'): { link: string; until: number } {
    const { name, address } = this.options;
    if (by === 'cloud' && !this.cloud.isIn) throw new Error('This server is in no account. Sign in with: login');
    const mode = by ?? (this.cloud.isIn && !this.direct ? 'cloud' : 'direct');
    const secret = randomBytes(24).toString('base64url');
    const until = Date.now() + LINK_FOR_MS;
    this.save({ links: [...this.kept.links.filter((l) => l.until > Date.now()), { hash: hashOf(secret), until }] });
    return { until, link: linkText({ mode, node: this.identity.node, key: this.identity.seal.key, secret, name, ...(mode === 'direct' && { url: this.direct ?? address }) }) };
  }

  list(): Array<Omit<Device, 'key'> & { online: boolean }> {
    const here = new Set([...this.guests].map((g) => g.device?.id));
    return this.kept.devices.map(({ key: _, ...device }) => ({ ...device, online: here.has(device.id) }));
  }

  /** What it has open ends at once. */
  revoke(id: string): void {
    if (!this.kept.devices.some((d) => d.id === id)) throw new Error(`There is no device ${id}`);
    this.save({ devices: this.kept.devices.filter((d) => d.id !== id) });
    for (const guest of [...this.guests]) if (guest.device?.id === id) this.refuse(guest, NOT_ALLOWED);
  }

  /** Somebody wants to let a desktop in without a link. */
  begin(): void {
    this.asksLeft = MOST_ASKS;
  }
  /** Who asks. Only while somebody looks here, so that nobody is asked out of the blue. */
  asks(): Ask | null {
    this.asksUntil = Date.now() + ASKED_FOR_MS;
    const ask = [...this.guests].find((g) => g.ask)?.ask ?? null;
    if (!ask && this.asksLeft === 0 && ![...this.guests].some((g) => g.hello.asks && !g.device)) throw new Error('Too many have asked without an end. If that was not you, somebody may be trying codes: look who is in your account. Otherwise begin anew with: vibeness-next pair');
    return ask;
  }

  decide(id: string, allow: boolean): void {
    const guest = [...this.guests].find((g) => g.ask?.id === id);
    if (!guest) throw new Error('It has given up');
    guest.ask = null;
    if (allow) this.asksLeft = 0;
    if (!allow) return this.refuse(guest, 'It was not let in there');
    guest.device = this.admit(guest, true);
    if (!guest.device) return this.refuse(guest, NOT_ALLOWED);
    clearTimeout(guest.late);
    guest.session.trust();
    guest.session.say({ paired: true });
  }

  /** A connection straight to this computer. `origin`: a website says so, and has a link that was not meant for it. */
  takeSocket(socket: Socket, origin: string | undefined): void {
    if (this.isClosed || origin !== undefined) return socket.close();
    // Whoever is known keeps their place, however many come and say nothing.
    const unknown = [...this.sockets].filter(([, isKnown]) => !isKnown);
    if (unknown.length >= MOST_UNKNOWN) unknown[0]![0].close();
    this.sockets.set(socket, false);
    // Whoever says nothing takes the place of somebody else.
    const late = setTimeout(() => socket.close(), HELLO_WITHIN_MS);
    let guest: Taken | null = null;
    takeDirect(socket, (pipe) => {
      guest = this.take(pipe);
      return {
        hear: (bytes) => {
          clearTimeout(late);
          guest!.hear(bytes);
          if (this.sockets.has(socket)) this.sockets.set(socket, true);
        },
        end: () => {
          clearTimeout(late);
          this.sockets.delete(socket);
          guest!.end();
        },
      };
    });
  }

  private take(pipe: Pipe): Taken {
    let guest: Guest | null = null;
    return {
      hear: (bytes) => {
        try {
          if (guest) guest.session.hear(bytes);
          else guest = this.greet(pipe, bytes);
        } catch {
          // Not from who it says it is, or somebody on the way has touched it.
          if (guest) this.leave(guest);
          pipe.close();
        }
      },
      end: () => void (guest && this.leave(guest)),
    };
  }

  private linkOf(secret: unknown): string | null {
    if (typeof secret !== 'string') return null;
    const hash = hashOf(secret);
    return this.kept.links.find((l) => l.until > Date.now() && isSame(l.hash, hash))?.hash ?? null;
  }

  private known = (key: string) => this.kept.devices.find((d) => d.key === key);

  private greet(pipe: Pipe, bytes: Uint8Array): Guest | null {
    const said = greeted(this.identity.seal, this.identity.node, bytes);
    if (!said) {
      pipe.send(Buffer.from([WIRE]));
      pipe.close();
      return null;
    }
    const { key, hello, answer } = said;
    const link = this.linkOf(hello.secret);
    const reason = this.reasonAgainst(key, hello, link);
    if (reason) {
      pipe.send(answer({ refused: reason, ...(reason === TOO_MANY && { later: true as const }) }).bytes);
      pipe.close();
      return null;
    }
    const asks = typeof hello.asks === 'string' ? hello.asks : null;
    // From here on they can know the code.
    if (asks) this.asksLeft--;
    const asked = Asking.begin().half;
    const welcome: Answer = { name: this.options.name, platform: PLATFORM, version: this.host.version, talk: this.host.talk, ...(asks && { asked }) };
    const { bytes: reply, sealed } = answer(welcome);
    const guest: Guest = {
      pipe, key, asked, hash: sealed.hash,
      hello: { name: nameOf(hello.name), link, asks },
      inbox: new ReleaseInbox(this.incoming, this.host.releases),
      device: null,
      ask: null,
      talk: null,
      late: setTimeout(() => this.refuse(guest, 'It took too long'), asks ? ANSWERED_WITHIN_MS : HELLO_WITHIN_MS),
      session: new Session(sealed, pipe, true, (value, data) => this.hear(guest, value, data)),
    };
    this.guests.add(guest);
    pipe.send(reply);
    return guest;
  }

  private reasonAgainst(key: string, { secret, asks }: Hello, link: string | null): string | null {
    if (this.guests.size >= MOST_GUESTS) return TOO_MANY;
    if (asks !== undefined) {
      if (Date.now() > this.asksUntil || this.asksLeft === 0) return 'Nobody waits for it there. Run `vibeness-next pair` on the server first';
      return [...this.guests].some((g) => g.hello.asks && !g.device) ? 'Another one is asking there. Try again in a moment' : null;
    }
    if (this.known(key) || link) return null;
    return secret === undefined ? NOT_ALLOWED : 'This link was used already, or is older than ten minutes. Get a new one from the server';
  }

  private refuse(guest: Guest, reason: string): void {
    guest.session.say({ refused: reason });
    this.leave(guest);
    guest.pipe.close();
  }

  /** The first answer to ours. Only now a link is used up, and by nobody else in the meantime. */
  private admit({ key, hello }: Guest, allowed = false): Device | null {
    const now = Date.now();
    const known = this.known(key);
    if (!known && !allowed && !(hello.link && this.kept.links.some((l) => l.hash === hello.link && l.until > now))) return null;
    if (!known && this.kept.devices.length >= MOST_DEVICES) return null;
    const device: Device = known ? { ...known, seenAt: now } : { id: `d-${randomBytes(4).toString('hex')}`, name: hello.name, key, pairedAt: now, seenAt: now };
    this.save({ links: this.kept.links.filter((l) => l.hash !== hello.link && l.until > now), devices: [...this.kept.devices.filter((d) => d.id !== device.id), device] });
    return device;
  }

  private hear(guest: Guest, value: any, data: Buffer | null): void {
    if (!guest.device && guest.hello.asks) {
      // Its half comes once, and nothing else counts until somebody has said yes.
      if (guest.ask || !Asking.fits(value?.asks, guest.hello.asks)) throw new Error('Not let in yet');
      guest.ask = { id: randomBytes(8).toString('hex'), name: guest.hello.name, code: Asking.code(guest.hash, value.asks, guest.asked) };
      return;
    }
    if (!guest.device) {
      guest.device = this.admit(guest);
      if (!guest.device) return this.refuse(guest, NOT_ALLOWED);
      clearTimeout(guest.late);
      guest.session.trust();
    }
    const say = (answer: unknown, options?: SayOptions) => {
      try {
        guest.session.say(answer, options);
      } catch (error) {
        const { id } = answer as { id?: number };
        if (id === undefined) console.error('For a device:', error);
        else guest.session.say({ id, error: (error as Error).message });
      }
    };
    if (value.release) {
      const { id } = value as ReleaseCall;
      return void guest.inbox.answer(value, data).then((ok) => say({ id, ok }), (error: Error) => say({ id, error: error.message }));
    }
    guest.talk ??= this.host.open(guest.device, say);
    guest.talk.hear(value);
  }

  private leave(guest: Guest): void {
    if (!this.guests.delete(guest)) return;
    clearTimeout(guest.late);
    guest.ask = null;
    guest.session.close();
    guest.inbox.close();
    guest.talk?.close();
  }

  async close(): Promise<void> {
    this.isClosed = true;
    for (const guest of [...this.guests]) {
      this.leave(guest);
      guest.pipe.close();
    }
    for (const socket of this.sockets.keys()) socket.close();
    await this.relay?.close();
  }
}

const PLATFORM = `${process.platform}/${process.arch}`;
