/**
 * The relay of the user: the way to a computer that nobody reaches from outside. It passes on what is sealed and cannot read it, so it
 * needs neither an account nor a certificate. The relay itself is in `relay/`.
 */
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cell, type Cell } from '../kernel/cell.ts';
import { appPath, isRelayKey, PROTOCOL, textFor } from '../relay/pass.ts';
import { signed, type Identity } from './identity.ts';
import { putOnCloudflare, type CloudflareOptions, type Put } from './cloudflare.ts';
import { isRecord } from './untrusted.ts';

export interface RelayAddress {
  url: string;
  /** Whoever has it may use the relay. It opens no computer. */
  key: string;
}

const PREFIX = 'vbr1:';
const ANSWERS_WITHIN_MS = 12_000;

/** One text for both, to be copied from one computer to another. */
export const relayText = ({ url, key }: RelayAddress): string => PREFIX + Buffer.from(JSON.stringify({ url, key })).toString('base64url');

export function readRelay(text: string): RelayAddress {
  const [, body] = /^vbr1:([\w-]+)$/.exec(text.trim()) ?? [];
  if (!body) throw new Error(`This is not a link of a relay. It begins with ${PREFIX}`);
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(body, 'base64url').toString());
  } catch {
    value = null;
  }
  if (!isRecord(value) || !isRelayKey(value.key) || typeof value.url !== 'string') throw new Error('This link is not whole. Copy it again');
  return { url: checkRelayUrl(value.url), key: value.key };
}

export function checkRelayUrl(text: string): string {
  if (!URL.canParse(text.trim())) throw new Error(`${text} is not an address`);
  const url = new URL(text.trim());
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('The address of a relay begins with http:// or https://');
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('The address of a relay is only a name and perhaps a port');
  return url.origin;
}

/** By how much the clocks of the relays are ahead. What is signed is worth something only for two minutes. */
const ahead = new Map<string, number>();
export function setClock({ url }: RelayAddress, now: unknown): void {
  if (typeof now === 'number' && Number.isFinite(now)) ahead.set(url, now - Date.now());
}

/** Relays on this very computer, and at which port. */
const near = new Map<string, number>();
export const setNear = (url: string, port: number | null): void => void (port === null ? near.delete(url) : near.set(url, port));

export function socketTo({ url, key }: RelayAddress, identity: Identity, at: string): WebSocket {
  const time = Date.now() + (ahead.get(url) ?? 0);
  const text = textFor(at, time);
  const mac = createHmac('sha256', Buffer.from(key, 'base64url')).update(`${text}\n${identity.sign.key}`).digest('base64url');
  const port = near.get(url);
  return new WebSocket(`${port === undefined ? url.replace(/^http/, 'ws') : `ws://127.0.0.1:${port}`}${at}`, [PROTOCOL, `${identity.sign.key}.${time}.${signed(identity, text)}.${mac}`]);
}

/** Asks for the room of this computer. Whoever is there and knows the key is the relay. */
export function reachRelay(relay: RelayAddress, identity: Identity, again = true): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = socketTo(relay, identity, appPath(identity.node));
    const end = (why: string | null) => {
      clearTimeout(late);
      // Before the socket closes, which may say so at once.
      if (why === null) resolve();
      else reject(new Error(why));
      socket.close();
    };
    const away = `There is no relay at ${relay.url}, or this computer does not reach it`;
    const late = setTimeout(() => end(away), ANSWERS_WITHIN_MS);
    socket.addEventListener('message', ({ data }) => {
      let said: unknown = null;
      try {
        said = JSON.parse(String(data));
      } catch {
        // As below.
      }
      if (!isRecord(said)) return end(away);
      if (said.op === 'host') return end(null);
      if (said.code === 'clock' && again) {
        setClock(relay, said.now);
        clearTimeout(late);
        // What this one says from here on does not count.
        resolve(reachRelay(relay, identity, false));
        return socket.close();
      }
      end(said.op === 'error' ? String(said.message).slice(0, 300) : away);
    });
    socket.addEventListener('close', () => end(away));
    // The end follows.
    socket.addEventListener('error', () => {});
  });
}

export interface RelayState {
  url: string | null;
  /** Others reach this computer through it. A server always lets them, a desktop only when its user wants it. */
  isHost: boolean;
  /** As a host, it is there now. */
  isReached: boolean;
  /** Why it is not. */
  trouble: string | null;
}
interface Kept extends RelayAddress {
  isHost: boolean;
}

/** Which relay this computer has. Hosts keep the address that they are reached at themselves, so another one here changes nothing there. */
export class OwnRelay {
  readonly state: Cell<RelayState> = cell<RelayState>({ url: null, isHost: false, isReached: false, trouble: null });
  private kept: Kept | null = null;

  constructor(private readonly options: { folder: string; identity: Identity; isServer: boolean; onChange(): void }) {
    try {
      if (!existsSync(this.file)) return;
      const { url, key, isHost } = JSON.parse(readFileSync(this.file, 'utf8')) as Kept;
      if (!isRelayKey(key)) throw new Error('the key is missing');
      this.kept = { url: checkRelayUrl(url), key, isHost: isHost === true };
      this.show();
    } catch (error) {
      console.error(`${this.file} is damaged, so there is no relay: ${error}`);
    }
  }

  private get file(): string {
    return path.join(this.options.folder, 'relay.json');
  }
  private show(isReached = false, trouble: string | null = null): void {
    this.state.set({ url: this.kept?.url ?? null, isHost: this.kept?.isHost ?? false, isReached, trouble });
  }

  get(): RelayAddress | null {
    return this.kept && { url: this.kept.url, key: this.kept.key };
  }
  /** Where this computer is to be found, or null. */
  get asHost(): RelayAddress | null {
    return this.kept?.isHost ? this.get() : null;
  }

  private save(kept: Kept | null): void {
    if (kept) {
      mkdirSync(this.options.folder, { recursive: true });
      writeFileSync(`${this.file}.tmp`, JSON.stringify(kept), { mode: 0o600 });
      renameSync(`${this.file}.tmp`, this.file);
    } else rmSync(this.file, { force: true });
    this.kept = kept;
    this.show();
    this.options.onChange();
  }

  /** Kept only if it answers. */
  async set(text: string): Promise<void> {
    const relay = readRelay(text);
    await reachRelay(relay, this.options.identity);
    this.save({ ...relay, isHost: this.options.isServer || (this.kept?.isHost ?? false) });
  }
  /** A new address at Cloudflare is not known everywhere at once. */
  async onCloudflare(options: Omit<CloudflareOptions, 'key'>, withinMs = 180_000): Promise<Exclude<Put, { url: string }> | null> {
    const key = randomBytes(32).toString('base64url');
    const put = await putOnCloudflare({ ...options, key });
    if (!('url' in put)) return put;
    for (const end = Date.now() + withinMs; ; await new Promise((r) => setTimeout(r, 3_000))) {
      try {
        await this.set(relayText({ url: put.url, key }));
        return null;
      } catch (error) {
        if (Date.now() > end) throw new Error(`The relay is at ${put.url}, but does not answer yet. Try it again in some minutes, and let it be replaced. The last reason: ${error instanceof Error ? error.message : error}`);
      }
    }
  }
  remove(): void {
    if (this.kept) this.save(null);
  }
  link(): string {
    if (!this.kept) throw new Error('This computer has no relay');
    return relayText(this.kept);
  }
  serve(isHost: boolean): void {
    if (!this.kept) throw new Error('Without a relay nobody reaches this computer. Add one first');
    if (this.kept.isHost !== isHost) this.save({ ...this.kept, isHost });
  }
  /** Null: it is there. */
  trouble(why: string | null): void {
    this.show(why === null, why);
  }
}
