/**
 * What is published, for tests: releases as `--pack` makes them, the installer and Bun, on this computer. The first part of an address says what
 * goes wrong on the way: `/one/Vibeness-linux-x64.tar.gz` is version 1.0.0 as it is, `/cut+one/…` breaks off again and again.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { generateKeyPairSync } from 'node:crypto';
import { packServer } from '../scripts/pack-server.ts';
import { buildRelease } from '../scripts/release.ts';
import { publicOf, seal } from '../src/program/releases.ts';

export const INSTALLER = path.join(import.meta.dir, '../../apps/site/public/install.sh');
const newKey = () => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;

/** `one` and `two` are right; `broken` is signed and does not start; `foreign` is signed by somebody else; `changed` was changed afterwards. */
export async function publish(folder: string) {
  const own = newKey();
  const at = (name: string) => path.join(folder, name);
  const base = await buildRelease(at('base'), '1.0.0');
  const make = async (name: string, version: string, key = own, change = (_: string) => {}, after = (_: string) => {}) => {
    const release = at(`${name}.release`);
    cpSync(base, release, { recursive: true });
    writeFileSync(path.join(release, 'release.json'), JSON.stringify({ ...JSON.parse(readFileSync(path.join(base, 'release.json'), 'utf8')), version }));
    change(release);
    seal(release, key);
    after(release);
    await packServer(release, at(name));
  };
  const core = (text: string) => (release: string) => writeFileSync(path.join(release, 'core/main.js'), text);
  await make('one', '1.0.0');
  await make('two', '1.1.0');
  await make('broken', '1.2.0', own, core('console.error("the core is broken"); process.exit(1);'));
  await make('foreign', '1.3.0', newKey());
  await make('changed', '1.3.0', own, undefined, core('process.exit(0)'));
  return { folder, key: publicOf(own) };
}

/** Bun as it was published, kept for the next time. The installer has its checksum. */
async function bun(name: string): Promise<Buffer> {
  const file = path.join(os.tmpdir(), 'vibeness-bun', name);
  if (!existsSync(file)) {
    const version = /^BUN="(.+)"$/m.exec(readFileSync(INSTALLER, 'utf8'))![1];
    const response = await fetch(`https://github.com/oven-sh/bun/releases/download/bun-v${version}/${name}`);
    if (!response.ok) throw new Error(`${name}: ${response.status}`);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  }
  return readFileSync(file);
}

/** `asked`: every path that was asked for. */
export async function serve(folder: string): Promise<{ port: number; asked: string[]; stop(): void }> {
  const asked: string[] = [];
  // By hand: the server of Bun writes something of its own behind what breaks off.
  const answer = async (socket: Socket, head: string) => {
    const url = /^GET (\S+)/.exec(head)?.[1] ?? '/';
    const [, first = '', name = ''] = url.split('/');
    asked.push(url);
    const say = (status: string, bytes: Uint8Array = Buffer.alloc(0), more = '', length = bytes.length) =>
      new Promise<void>((sent) => socket.write(Buffer.concat([Buffer.from(`HTTP/1.1 ${status}\r\nContent-Length: ${length}\r\nConnection: close\r\n${more}\r\n`), bytes]), () => sent()));
    if (first === 'install.sh') return say('200 OK', readFileSync(INSTALLER));
    const [kind, wrong] = first.split('+').reverse() as [string, string?];
    let bytes: Buffer;
    try {
      bytes = kind === 'bun' ? await bun(name) : readFileSync(path.join(folder, kind, name));
    } catch {
      return say('404 Not Found');
    }
    const isSum = name.endsWith('.sha256');
    if (wrong === 'damaged' && !isSum) bytes = Buffer.concat([bytes.subarray(0, -1), Buffer.from([bytes.at(-1)! ^ 1])]);
    const from = Number(/^range: bytes=(\d+)-/im.exec(head)?.[1] ?? 0);
    if (from >= bytes.length) return say('416 Range Not Satisfiable');
    const rest = bytes.subarray(from);
    // `cut`: each time a third of it comes through. `dead`: never more than the beginning.
    const most = isSum || !wrong || wrong === 'damaged' ? rest.length : wrong === 'cut' ? Math.ceil(bytes.length / 3) : from ? 0 : 1_000;
    await say(from ? '206 Partial Content' : '200 OK', rest.subarray(0, most), from ? `Content-Range: bytes ${from}-${bytes.length - 1}/${bytes.length}\r\n` : '', rest.length);
  };
  const server = createServer((socket) => {
    let head = '';
    socket.on('error', () => {});
    socket.on('data', (data) => {
      const isWhole = head.includes('\r\n\r\n');
      head += data;
      if (!isWhole && head.includes('\r\n\r\n')) void answer(socket, head).then(() => socket.end());
    });
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  return { port: (server.address() as AddressInfo).port, asked, stop: () => void server.close() };
}
