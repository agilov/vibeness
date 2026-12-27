import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import { EMPTY, replay, type Chat, type JournalLine } from '../src/base/chat.ts';

export const AGENT = { command: 'node', args: [path.join(import.meta.dir, 'fake-agent.mjs')] };

export const temp = () => mkdtempSync(path.join(os.tmpdir(), 'vibeness-next-'));
export const drop = (folder: string) => rmSync(folder, { recursive: true, force: true });

export async function freePort(): Promise<number> {
  const server = net.createServer().listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address() as net.AddressInfo;
  await new Promise((r) => server.close(r));
  return port;
}

/** Two releases that differ in their version. */
export async function releases(folder: string): Promise<{ one: string; two: string }> {
  const one = await buildRelease(path.join(folder, '1'), '1');
  const two = path.join(folder, '2');
  cpSync(one, two, { recursive: true });
  writeFileSync(path.join(two, 'release.json'), JSON.stringify({ version: '2' }));
  return { one, two };
}

export async function until<T>(what: string, look: () => T | Promise<T>, ms = 8_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const found = await Promise.resolve().then(look).catch(() => null);
    if (found) return found as NonNullable<T>;
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await Bun.sleep(10);
  }
}

/** A client without a window. */
export class Remote {
  constructor(readonly url: string, readonly token: string) {}
  async call<T = any>(action: string, args: unknown = {}): Promise<T> {
    const response = await fetch(`${this.url}/call`, { method: 'POST', headers: { 'x-token': this.token }, body: JSON.stringify({ action, args }) });
    const { result, error } = (await response.json()) as { result: T; error?: string };
    if (error) throw new Error(error);
    return result;
  }
  /** Everything the core tells at the start. */
  async states(): Promise<Record<string, any>> {
    const stop = new AbortController();
    const response = await fetch(`${this.url}/events?token=${this.token}`, { signal: stop.signal });
    if (!response.ok) throw new Error(`${response.status}`);
    const states: Record<string, any> = {};
    let text = '';
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      text += new TextDecoder().decode(chunk);
      if (text.includes('"type":"ready"')) break;
    }
    stop.abort();
    for (const [, data] of text.matchAll(/^data: (.*)$/gm)) {
      const message = JSON.parse(data!);
      if (message.type === 'state') states[message.name] = message.value;
      if (message.type === 'hello') states.hello = message;
    }
    return states;
  }
}

export const chatFile = (home: string, id: string) => path.join(home, 'data', 'chats', `${id}.jsonl`);
export const linesOf = (home: string, id: string) =>
  readFileSync(chatFile(home, id), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as JournalLine);
export const chatOf = (home: string, id: string): Chat => linesOf(home, id).reduce(replay, EMPTY);
export const textOf = (chat: Chat, at = -1) => (chat.messages.at(at)?.parts ?? []).map((p) => (p.type === 'text' ? p.text : '')).join('');

export function writeFeature(folder: string, id: string, files: Record<string, string>, manifest: object = {}): string {
  const at = path.join(folder, id);
  mkdirSync(at, { recursive: true });
  if (!existsSync(path.join(at, 'feature.json')))
    writeFileSync(path.join(at, 'feature.json'), JSON.stringify({ id, name: id, description: '', api: 1, ...manifest }));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(at, name), text);
  return at;
}
