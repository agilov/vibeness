/**
 * What a desktop and a server say to each other before they know that they are of the same version, and how the one brings the
 * other to its own. **None of this changes any more once it is out there**, or a server from before could not be reached: whatever is
 * new belongs into the talk that comes afterwards and has a number (`TALK`). `test/hosts-old.ts` keeps both sides as they were.
 *
 *   device   2, then the first message of `noise.ts` with {name, secret?, asks?}
 *   host     2, then the second with {name, platform, version, talk, asked?}   or   {refused}
 *            {refused, later: true}: nothing is wrong with the device, and it may try again by itself
 *            or only its number, if it does not know that of the device
 *
 * `secret` is that of a pairing link. `asks` and `asked` belong to pairing without one, see `Asking`. Whoever calls has proved who
 * they are only with the next message, so a host does nothing before that. From then on every message is sealed, and one of these:
 *
 *   0, flags, line (2 bytes), a piece       of a message on that line. Flags: 1 more follows, 2 it has data behind its JSON
 *   1, count (4 bytes)                      so many pieces have arrived
 *
 * A piece that is followed by more has 1,024 bytes at least, and all messages that have begun and not ended 128 MB at most.
 *
 * Lines are there so that a large message does not hold up the others: whatever waits goes out in turns. What is on one line
 * arrives in its order. A message with data is the length of its JSON (4 bytes), the JSON, and the data.
 *
 * Messages of this part:  {id, release:'offer', head} → {id, ok:{need}}    {id, release:'part'} with data → {id, ok:{had}}
 *                         {id, release:'use'} → no answer, but another version when it is called again; or, everywhere, {id, error}
 *                         {refused}, and the end       {paired:true}, when the host has said yes to who asked
 * Whatever else there is belongs to the talk, and who does not know it passes it over. With `again`, a release that did not start
 * there is tried once more.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { call, called, MOST_BYTES, type Cipher, type Sealed, type SealKeys } from './noise.ts';

export const WIRE = 2;

export interface Hello {
  name: string;
  secret?: string;
  /** What the device will say later is fixed with this. */
  asks?: string;
}
export interface Welcome {
  name: string;
  platform: string;
  version: string;
  talk: number;
  asked?: string;
}
export type Answer = Welcome | { refused: string; later?: true };

/** What brings a server to another version. The answers have the same `id`. */
export type ReleaseCall = { id: number; release: 'offer'; head: string; again?: true } | { id: number; release: 'part' } | { id: number; release: 'use' };

/** Bytes that go one way and arrive in order, or end. */
export interface Pipe {
  send(bytes: Uint8Array): void;
  close(): void;
}

const prologue = (node: string) => Buffer.from(`vibeness ${WIRE} ${node}`);
const json = (value: unknown) => Buffer.from(JSON.stringify(value));
const parsed = (bytes: Uint8Array): any => {
  const value = JSON.parse(Buffer.from(bytes).toString());
  if (typeof value !== 'object' || value === null) throw new Error('Not a message');
  return value;
};
const framed = (message: Uint8Array) => Buffer.concat([Buffer.from([WIRE]), message]);

/** The first message to a host, and what to make of its answer. */
export function greet(own: SealKeys, host: { node: string; key: string }, hello: Hello): { first: Buffer; answered(bytes: Uint8Array): { answer: Answer; sealed: Sealed } } {
  const { message, answered } = call(own, host.key, prologue(host.node), json(hello));
  return {
    first: framed(message),
    answered(bytes) {
      if (bytes[0] !== WIRE) throw new Error('It speaks in another way. Update Vibeness on both computers');
      const { payload, sealed } = answered(bytes.subarray(1));
      return { answer: parsed(payload), sealed };
    },
  };
}

/** Of a device that has said something. Null: it speaks in another way, and gets our number. */
export function greeted(own: SealKeys, node: string, bytes: Uint8Array): { key: string; hello: Hello; answer(answer: Answer): { bytes: Buffer; sealed: Sealed } } | null {
  if (bytes[0] !== WIRE) return null;
  const { key, payload, answer } = called(own, prologue(node), bytes.subarray(1));
  return {
    key,
    hello: parsed(payload),
    answer(value) {
      const { message, sealed } = answer(json(value));
      return { bytes: framed(message), sealed };
    },
  };
}

/** Of one message, and of all that have begun to arrive. */
const MOST_WHOLE = 128 * 1024 * 1024;
/** Of all that waits to be sent, for somebody who does not take it. */
const MOST_WAITING = 2 * MOST_WHOLE;
/** Of somebody who has not been let in. */
const MOST_OF_STRANGERS = 16_384;
/** Or a few bytes of theirs would cost us many. */
const LEAST_PIECE = 1_024;
const HEAD = 4;
const PIECE = MOST_BYTES - 16 - HEAD;
const TOLD_EVERY = 4;
/** So many pieces are on their way at most, about a megabyte: whatever is new waits for no more than that. */
const MOST_ON_THE_WAY = 16;
const MOST_LINES = 1_000;

/** One connection between a device and a host, after both have said who they are. */
export class Session {
  private readonly out: Cipher;
  private readonly in: Cipher;
  private sent = 0;
  private arrived = 0;
  private had = 0;
  /** What waits, by its line. The first one is next. */
  private readonly waiting = new Map<number, Array<{ bytes: Buffer; at: number; hasData: boolean }>>();
  private waitingBytes = 0;
  /** Of messages of which a part has gone. */
  private begun = 0;
  private readonly parts = new Map<number, Buffer[]>();
  private partBytes = 0;
  private isOver = false;

  /** `isStranger`: until `trust`, only short messages are taken. */
  constructor(sealed: Sealed, private readonly pipe: Pipe, private isStranger: boolean, private readonly on: (value: any, data: Buffer | null) => void) {
    this.out = sealed.out;
    this.in = sealed.in;
  }

  trust(): void {
    this.isStranger = false;
  }

  /** `line`: any number for those that have to stay in order among themselves. Throws for what is too large to go over at all. */
  say(value: unknown, { data, line = 0 }: { data?: Uint8Array | null; line?: number } = {}): void {
    if (this.isOver) return;
    let bytes = json(value);
    if (data) {
      const length = Buffer.alloc(4);
      length.writeUInt32BE(bytes.length);
      bytes = Buffer.concat([length, bytes, data]);
    }
    if (bytes.length > MOST_WHOLE) throw new Error(`This is too large to go to another computer (${Math.ceil(bytes.length / 1_048_576)} MB, and at most ${MOST_WHOLE / 1_048_576})`);
    if ((this.waitingBytes += bytes.length) > MOST_WAITING) return this.end();
    const queue = this.waiting.get(line & 0xffff);
    if (queue) queue.push({ bytes, at: 0, hasData: Boolean(data) });
    else this.waiting.set(line & 0xffff, [{ bytes, at: 0, hasData: Boolean(data) }]);
    this.go();
  }

  private go(): void {
    while (!this.isOver && this.sent - this.arrived < MOST_ON_THE_WAY) {
      // The other side keeps what is not whole, and has no room for more than that. There is always one: none has begun, or one goes on.
      const next = [...this.waiting].find(([, [first]]) => first!.at > 0 || this.begun + first!.bytes.length <= MOST_WHOLE);
      if (!next) return;
      const [line, queue] = next;
      const message = queue[0]!;
      if (message.at === 0) this.begun += message.bytes.length;
      const piece = message.bytes.subarray(message.at, message.at + PIECE);
      message.at += piece.length;
      const isWhole = message.at >= message.bytes.length;
      const head = Buffer.from([0, (isWhole ? 0 : 1) | (message.hasData ? 2 : 0), line >> 8, line & 0xff]);
      if (isWhole) {
        queue.shift();
        this.begun -= message.bytes.length;
      }
      this.waitingBytes -= piece.length;
      // Its line goes behind the others.
      this.waiting.delete(line);
      if (queue.length > 0) this.waiting.set(line, queue);
      this.sent++;
      this.pipe.send(this.out.seal(Buffer.concat([head, piece])));
    }
  }

  /** Throws for whatever is not the next message of the other side: then the connection is worth nothing any more. */
  hear(bytes: Uint8Array): void {
    if (this.isOver) return;
    const plain = this.in.open(bytes);
    if (plain[0] === 1 && plain.length === 5) {
      const count = plain.readUInt32BE(1);
      if (count < this.arrived || count > this.sent) throw new Error('It counts wrongly');
      this.arrived = count;
      return this.go();
    }
    if (plain[0] !== 0 || plain.length < HEAD) throw new Error('Not a message');
    if (++this.had % TOLD_EVERY === 0) {
      const told = Buffer.alloc(5);
      told[0] = 1;
      told.writeUInt32BE(this.had, 1);
      this.pipe.send(this.out.seal(told));
    }
    const line = plain.readUInt16BE(2);
    const parts = this.parts.get(line) ?? [];
    parts.push(plain.subarray(HEAD));
    if ((this.partBytes += plain.length - HEAD) > (this.isStranger ? MOST_OF_STRANGERS : MOST_WHOLE)) throw new Error('A message is too large');
    if (plain[1]! & 1) {
      if (plain.length - HEAD < LEAST_PIECE) throw new Error('Not a message');
      this.parts.set(line, parts);
      if (this.parts.size > MOST_LINES) throw new Error('Too much at once');
      return;
    }
    this.parts.delete(line);
    const whole = Buffer.concat(parts);
    this.partBytes -= whole.length;
    if (!(plain[1]! & 2)) return this.on(parsed(whole), null);
    const end = 4 + (whole.length < 4 ? Infinity : whole.readUInt32BE(0));
    if (end > whole.length) throw new Error('Not a message');
    this.on(parsed(whole.subarray(4, end)), whole.subarray(end));
  }

  private end(): void {
    this.close();
    this.pipe.close();
  }

  close(): void {
    this.isOver = true;
    this.waiting.clear();
    this.parts.clear();
  }
}

/** A line for whatever has to stay in order with others of the same name. Never 0, which is for the rest. */
export const lineOf = (name: string): number => (createHash('sha256').update(name).digest().readUInt16BE(0) % 0xffff) + 1;

/**
 * Pairing without a link. The keys come from the relay, which could have put its own there and sit between the two. So both show
 * a number made of all that was said, and the person looks whether it is the same. The device fixes its half (`asks`) before it
 * sees that of the host (`asked`), and shows it only afterwards (`{asks}`).
 *
 * That leaves the one in between a guess of one in a million for every time that it asks the host: it learns the number of the host
 * before the host does, and can leave when it is the wrong one. So **every time counts, also those that nobody has seen**, and after
 * a few the host asks no more until somebody there begins anew (`Devices.begin`). A desktop asks only when somebody has clicked.
 */
export const Asking = {
  /** Of the device. */
  begin(): { half: string; asks: string } {
    const half = randomBytes(32).toString('base64url');
    return { half, asks: Asking.fixed(half) };
  },
  fixed: (half: string): string => createHash('sha256').update(`vibeness asks ${half}`).digest('base64url'),
  fits: (half: unknown, asks: string): half is string => {
    if (typeof half !== 'string' || half.length !== 43) return false;
    const [a, b] = [Buffer.from(Asking.fixed(half)), Buffer.from(asks)];
    return a.length === b.length && timingSafeEqual(a, b);
  },
  /** Six digits. */
  code: (hash: Uint8Array, device: string, host: string): string => {
    const n = createHmac('sha256', `${device}.${host}`).update(hash).digest().readUIntBE(0, 6) % 1_000_000;
    return String(n).padStart(6, '0');
  },
};
