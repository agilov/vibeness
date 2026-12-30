/**
 * The room of one host at the relay: its computer on one side, those who talk to it on the other. What they say is sealed between
 * them; the room does not look at it and only passes the bytes on. Who may come in is decided before (`pass.ts`).
 *
 *   to a host      {op:'ready'}  {op:'join', peer}  {op:'leave', peer}       peer (4 bytes), bytes
 *   from a host    {op:'drop', peer}                                         peer (4 bytes), bytes
 *   to an app      {op:'host', online}                                       bytes
 *   from an app                                                              bytes
 *   to both        {op:'error', code, message, now?}, and the end
 *
 * Text is for the relay, binary for the other side. The other half is `hosts/relay.ts` and `hosts/dial.ts`. The room is the same on a
 * server (`serve.ts`) and on Cloudflare (`worker.ts`), where it forgets itself between two messages: all that it knows is at its sockets.
 */
import type { Seat } from './pass.ts';

export interface Guest extends Seat {
  /** The number of an app. */
  peer: number;
  since: number;
  /** Turned away. Closing only asks the other side to go, so nothing it says after this counts. */
  isGone?: true;
}

/** What the room needs from wherever it runs. */
export interface Sockets<S extends object> {
  /** Those of this room that are open. */
  all(): S[];
  guest(socket: S): Guest | null;
  keep(socket: S, guest: Guest): void;
  send(socket: S, message: string | Uint8Array<ArrayBuffer>): void;
  close(socket: S, code: number, why: string): void;
  /** When it has pinged the last time. */
  pingedAt(socket: S): number;
}

export const MOST_APPS = 24;
/** The largest that can be sealed at once, and the number in front of it. */
export const MOST_BYTES = 65_535 + 4;
/** Both sides ping every 55 seconds. */
const SILENT_MS = 150_000;
/** Messages: so many at once, and so many every second after that. A host answers everyone, so it may say more. */
const RATES = { host: { burst: 20_000, perSecond: 2_000 }, app: { burst: 6_000, perSecond: 500 } };

export class Room<S extends object> {
  /** Lost when the room sleeps, and then nobody was talking. */
  private readonly buckets = new WeakMap<S, { left: number; at: number }>();

  constructor(private readonly sockets: Sockets<S>) {}

  /** `take`: opens the socket. It is not called if there is no room, and the reason comes back. */
  enter(seat: Seat, take: (guest: Guest) => S): string | null {
    if (seat.role === 'app') {
      for (const [socket, guest] of this.present('app')) if (!this.isAlive(socket, guest)) this.letGo(socket, guest, 1001, 'No sign of life');
      if (this.present('app').length >= MOST_APPS) return 'Too many devices are connected to this host';
    }
    const before = seat.role === 'host' ? this.present('host') : [];
    const guest: Guest = { ...seat, peer: seat.role === 'app' ? this.newNumber() : 0, since: Date.now() };
    const socket = take(guest);
    this.sockets.keep(socket, guest);
    if (seat.role === 'app') {
      const host = this.host();
      this.say(socket, { op: 'host', online: host !== null });
      if (host) this.say(host, { op: 'join', peer: guest.peer });
      return null;
    }
    // The new connection knows nothing of what was open on the old one, so for the apps the host goes and comes.
    for (const [old, was] of before) {
      this.sockets.keep(old, { ...was, isGone: true });
      this.sockets.close(old, 1000, 'It has come again');
    }
    if (before.length > 0) this.tellApps(false);
    this.say(socket, { op: 'ready' });
    for (const [, { peer }] of this.present('app')) this.say(socket, { op: 'join', peer });
    this.tellApps(true);
    return null;
  }

  hear(socket: S, message: string | Uint8Array): void {
    const guest = this.sockets.guest(socket);
    if (!guest || guest.isGone) return;
    if (!this.mayTalk(socket, guest)) return this.refuse(socket, guest, 'rate', 'Too many messages');
    if (typeof message === 'string') {
      if (guest.role === 'host') this.fromHost(message);
      return;
    }
    if (message.byteLength > MOST_BYTES) return this.refuse(socket, guest, 'large', 'A message is too large');
    if (guest.role === 'app') {
      const host = this.host();
      if (!host) return this.say(socket, { op: 'host', online: false });
      const bytes = new Uint8Array(4 + message.byteLength);
      new DataView(bytes.buffer).setUint32(0, guest.peer);
      bytes.set(message, 4);
      return this.sockets.send(host, bytes);
    }
    if (message.byteLength <= 4) return;
    const app = this.app(new DataView(message.buffer, message.byteOffset).getUint32(0));
    if (app) this.sockets.send(app[0], new Uint8Array(message.subarray(4)));
  }

  private fromHost(message: string): void {
    let said: { op?: unknown; peer?: unknown } | null = null;
    try {
      said = JSON.parse(message);
    } catch {
      // Nothing it could mean.
    }
    if (said?.op !== 'drop' || typeof said.peer !== 'number') return;
    const app = this.app(said.peer);
    if (!app) return;
    // The host knows already.
    this.sockets.keep(app[0], { ...app[1], isGone: true });
    this.sockets.close(app[0], 1000, 'The host has closed it');
  }

  /** The socket has closed by itself. */
  left(socket: S): void {
    const guest = this.sockets.guest(socket);
    // Of those who were turned away it was told already.
    if (!guest || guest.isGone) return;
    this.sockets.keep(socket, { ...guest, isGone: true });
    this.tellGone(guest);
  }

  private newNumber(): number {
    for (;;) {
      const [n] = crypto.getRandomValues(new Uint32Array(1));
      if (n && !this.app(n)) return n;
    }
  }

  private present(role: Seat['role']): Array<[S, Guest]> {
    return this.sockets.all().flatMap((socket): Array<[S, Guest]> => {
      const guest = this.sockets.guest(socket);
      return guest && !guest.isGone && guest.role === role ? [[socket, guest]] : [];
    });
  }
  private app = (peer: number): [S, Guest] | undefined => this.present('app').find(([, guest]) => guest.peer === peer);

  private host(): S | null {
    const [found] = this.present('host');
    if (!found) return null;
    if (this.isAlive(...found)) return found[0];
    // It slept, or its network did. If it wakes up it has to come again, or nobody would hear that it is back.
    this.letGo(...found, 1001, 'No sign of life');
    return null;
  }

  /** A computer that lost its power does not close its socket. */
  private isAlive = (socket: S, { since }: Guest): boolean => Date.now() - Math.max(this.sockets.pingedAt(socket), since) < SILENT_MS;

  private tellApps(online: boolean): void {
    for (const [socket] of this.present('app')) this.say(socket, { op: 'host', online });
  }
  private tellGone({ role, peer }: Guest): void {
    if (role === 'host') return this.tellApps(false);
    const host = this.host();
    if (host) this.say(host, { op: 'leave', peer });
  }

  private letGo(socket: S, guest: Guest, code: number, why: string): void {
    this.sockets.keep(socket, { ...guest, isGone: true });
    this.tellGone(guest);
    this.sockets.close(socket, code, why);
  }
  private refuse(socket: S, guest: Guest, code: string, message: string): void {
    this.say(socket, { op: 'error', code, message });
    this.letGo(socket, guest, 1008, message);
  }

  private mayTalk(socket: S, { role }: Guest): boolean {
    const { burst, perSecond } = RATES[role];
    const now = Date.now();
    const bucket = this.buckets.get(socket) ?? { left: burst, at: now };
    bucket.left = Math.min(burst, bucket.left + ((now - bucket.at) / 1000) * perSecond) - 1;
    bucket.at = now;
    this.buckets.set(socket, bucket);
    return bucket.left > 0;
  }

  private say = (socket: S, message: object) => this.sockets.send(socket, JSON.stringify(message));
}
