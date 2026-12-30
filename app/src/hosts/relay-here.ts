/** The relay on this server, for all computers of the user: `vibeness relay here http://203.0.113.7:1530`. It runs with the core. */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isRelayKey } from '../relay/pass.ts';
import { startRelay } from '../relay/serve.ts';
import { checkRelayUrl, relayText, setNear } from './own-relay.ts';

export const RELAY_PORT = 1530;
const AGAIN_AFTER_MS = 5_000;
/** The key stays when the relay goes: if it comes back, everything of the user still knows it. */
interface Kept {
  key: string;
  url: string | null;
}

export class RelayHere {
  private readonly file: string;
  private running: { url: string; stop(): void } | null = null;
  private again: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly folder: string) {
    this.file = path.join(folder, 'relay-here.json');
  }

  private read(): Kept | null {
    if (!existsSync(this.file)) return null;
    const { key, url } = JSON.parse(readFileSync(this.file, 'utf8')) as Kept;
    if (!isRelayKey(key)) throw new Error(`${this.file} is damaged`);
    return { key, url: url === null ? null : checkRelayUrl(url) };
  }
  private save(kept: Kept): void {
    mkdirSync(this.folder, { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(kept), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
  }

  private begin(key: string, url: string): void {
    const { protocol, port: said } = new URL(url);
    // With a certificate, something in front of it leads here, from this computer.
    const at = protocol === 'http:' ? { port: Number(said || 80) } : { port: RELAY_PORT, hostname: '127.0.0.1' };
    let relay: ReturnType<typeof startRelay>;
    try {
      relay = startRelay({ key, ...at });
    } catch (error) {
      throw new Error(`The relay cannot listen at port ${at.port}: ${error instanceof Error ? error.message : error}`);
    }
    // Many servers do not reach themselves at the address that others have for them.
    setNear(url, relay.port);
    this.running = { url, stop: relay.stop };
  }
  private end(): void {
    clearTimeout(this.again);
    if (!this.running) return;
    setNear(this.running.url, null);
    this.running.stop();
    this.running = null;
  }

  open(): void {
    try {
      const kept = this.read();
      if (kept?.url) this.begin(kept.key, kept.url);
    } catch (error) {
      console.error(error instanceof Error ? error.message : error);
      this.again = setTimeout(() => this.open(), AGAIN_AFTER_MS);
    }
  }
  /** Gives its link. */
  set(address: string): string {
    const url = checkRelayUrl(address);
    const before = this.read();
    const key = before?.key ?? randomBytes(32).toString('base64url');
    if (this.running?.url !== url) {
      this.end();
      try {
        this.begin(key, url);
      } catch (error) {
        if (before?.url) this.open();
        throw error;
      }
      this.save({ key, url });
    }
    return relayText({ url, key });
  }
  remove(): void {
    this.end();
    const kept = this.read();
    if (kept) this.save({ ...kept, url: null });
  }
  close(): void {
    this.end();
  }
}
