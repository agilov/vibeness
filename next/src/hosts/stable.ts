/**
 * What a desktop and a server say to each other before they know that they are of the same version, and how the one brings the
 * other to its own. **None of this ever changes**, or a server from before could not be reached any more: whatever is new
 * belongs into the talk that comes afterwards and has a number (`TALK`). `test/hosts-old.ts` keeps both sides as they were.
 *
 *   device   {t:'hello', v:1, nonce, name, secret?}      `secret` is that of a pairing link
 *   host     {t:'welcome', to, nonce, name, platform, version, talk}   or   {t:'refused', to, reason}
 *   both     {t:'say', s, by, n, d, more?}               `s` is both nonces, `n` counts from 1 in each direction
 *   both     {t:'had', s, by, n}                         every 16th has arrived; at most 48 are on their way
 *   both     {t:'lost', s}                               something is missing or was there before: begin anew
 *
 * All of it is sealed with the keys of the two (`packages/protocol`), so nobody else can write a message. But whoever carries
 * them can keep, repeat and mix them. Hence the nonces, the side and the number: what is not the next one ends the connection.
 * A host does nothing for a device before that has answered its nonce.
 *
 * In `d`, as JSON:  {id, release:'offer', head} → {id, ok:{need}}    {id, release:'part', data} → {id, ok:{had}}
 *                   {id, release:'use'} → no answer, but another version after the next `hello`; or, everywhere, {id, error}
 * Whatever else is in `d` belongs to the talk, and who does not know it passes it over. With `again`, a release that did not start there
 * is tried once more.
 */
import { randomBytes } from 'node:crypto';
import { MAX_CHUNK_RAW_BYTES } from '../../../packages/protocol/src/relay-protocol.ts';
import type { RelayMessage } from '../sdk/relay.ts';

export interface Hello {
  t: 'hello';
  v: 1;
  nonce: string;
  name: string;
  secret?: string;
}
export interface Welcome {
  t: 'welcome';
  to: string;
  nonce: string;
  name: string;
  platform: string;
  version: string;
  talk: number;
}
export interface Refusal {
  t: 'refused';
  to: string;
  reason: string;
}
interface Say {
  t: 'say';
  s: string;
  by: Side;
  n: number;
  d: string;
  more?: true;
}
interface Had {
  t: 'had';
  s: string;
  by: Side;
  n: number;
}
interface Lost {
  t: 'lost';
  s: string;
}
export type Side = 'device' | 'host';
export type StableMessage = Hello | Welcome | Refusal | Say | Had | Lost;

/** What brings a server to another version. The answers have the same `id`. */
export type ReleaseCall = { id: number; release: 'offer'; head: string; again?: true } | { id: number; release: 'part'; data: string } | { id: number; release: 'use' };

export const newNonce = (): string => randomBytes(18).toString('base64url');
export const isNonce = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{24}$/.test(value);
/** The relay client knows the messages of today's product. For it, these are some more. */
export const asRelayMessage = (message: StableMessage): RelayMessage => message as unknown as RelayMessage;

/** Of one message, put together again. */
const MOST_LETTERS = 64 * 1024 * 1024;
/** Of all that waits to be sent, for somebody who does not take it. */
const MOST_WAITING = 4 * MOST_LETTERS;
const PIECE = 170_000;
const TOLD_EVERY = 16;
const MOST_ON_THE_WAY = 48;
const bytesOf = (message: object) => Buffer.byteLength(JSON.stringify(message));

/** One connection between a device and a host, after both have said who they are. */
export class Session {
  private sent = 0;
  private arrived = 0;
  private had = 0;
  private waiting: string[] = [];
  /** How much of the first one that waits has been sent. */
  private at = 0;
  private waitingLetters = 0;
  private parts: string[] = [];
  private letters = 0;
  private isOver = false;

  constructor(
    private readonly id: string,
    private readonly side: Side,
    private readonly send: (message: StableMessage) => void,
    private readonly on: { text(text: string): void; lost(): void },
  ) {}

  say(value: unknown): void {
    if (this.isOver) return;
    const text = JSON.stringify(value);
    this.waiting.push(text);
    if ((this.waitingLetters += text.length) > MOST_WAITING) return this.lose();
    this.go();
  }

  private go(): void {
    while (this.waiting.length > 0 && this.sent - this.arrived < MOST_ON_THE_WAY) {
      const text = this.waiting[0]!;
      const message = (size: number): Say => ({ t: 'say', s: this.id, by: this.side, n: this.sent + 1, d: text.slice(this.at, this.at + size), ...(this.at + size < text.length && { more: true as const }) });
      let size = PIECE;
      // Signs take one byte or many, and each message has to fit into one frame.
      while (bytesOf(message(size)) > MAX_CHUNK_RAW_BYTES) size = Math.floor(size / 2);
      this.send(message(size));
      this.sent++;
      this.at += size;
      if (this.at < text.length) continue;
      this.waiting.shift();
      this.waitingLetters -= text.length;
      this.at = 0;
    }
  }

  /** Returns whether this message was the next one. */
  hear(message: StableMessage): boolean {
    // One of an older connection says nothing about this one, and neither does what has come back from here.
    if (this.isOver || !('s' in message) || message.s !== this.id) return false;
    if (message.t === 'lost') {
      this.end();
      return false;
    }
    if (message.by === this.side) return false;
    if (message.t === 'had') {
      if (!Number.isInteger(message.n) || message.n <= this.arrived || message.n > this.sent) return false;
      this.arrived = message.n;
      this.go();
      return false;
    }
    if (message.t !== 'say') return false;
    if (message.n !== this.had + 1 || typeof message.d !== 'string' || (this.letters += message.d.length) > MOST_LETTERS) {
      this.lose();
      return false;
    }
    if (++this.had % TOLD_EVERY === 0) this.send({ t: 'had', s: this.id, by: this.side, n: this.had });
    this.parts.push(message.d);
    if (message.more) return true;
    const text = this.parts.join('');
    this.parts = [];
    this.letters = 0;
    this.on.text(text);
    return true;
  }

  private lose(): void {
    this.send({ t: 'lost', s: this.id });
    this.end();
  }

  private end(): void {
    this.close();
    this.on.lost();
  }

  close(): void {
    this.isOver = true;
    this.parts = [];
    this.waiting = [];
  }
}
