import { afterAll, afterEach, expect, test } from 'bun:test';
import path from 'node:path';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { newIdentity, type Identity } from '../src/hosts/identity.ts';
import { socketTo, type RelayAddress } from '../src/hosts/own-relay.ts';
import { appPath, HOST_PATH } from '../src/relay/pass.ts';
import { MOST_APPS, MOST_BYTES } from '../src/relay/room.ts';
import { startRelay } from '../src/relay/serve.ts';
import { OwnRelay, setNear } from '../src/hosts/own-relay.ts';
import { putOnCloudflare, SCRIPT } from '../src/hosts/cloudflare.ts';
import { account, TOKEN } from './cloudflare.ts';
import { drop, temp, until } from './help.ts';

const KEY = 'k'.repeat(43);

/** The same relay on a server and as Cloudflare runs it. */
const built = async () => (await Bun.build({ entrypoints: [path.join(import.meta.dir, '../src/relay/worker.ts')], target: 'browser', format: 'esm' })).outputs[0]!.text();
async function onCloudflare(script?: string, key = KEY) {
  const worker = new Miniflare(convertV4MiniflareOptions({ modules: true, script: script ?? (await built()), compatibilityDate: '2026-12-01', bindings: { RELAY_KEY: key }, durableObjects: { ROOMS: { className: 'HostRoom', useSQLite: true } }, port: 0, host: '127.0.0.1' }));
  return { url: (await worker.ready).origin, stop: () => worker.dispose() };
}
const here = startRelay({ key: KEY, port: 0, hostname: '127.0.0.1' });
const places = { 'on a server': { url: `http://127.0.0.1:${here.port}`, stop: here.stop }, 'on Cloudflare': await onCloudflare() };
afterAll(() => Promise.all(Object.values(places).map((p) => p.stop())));
const ends: WebSocket[] = [];
afterEach(() => ends.splice(0).forEach((s) => s.close()));

function talk(url: string, identity: Identity, at: string, key = KEY) {
  const socket = socketTo({ url, key }, identity, at);
  socket.binaryType = 'arraybuffer';
  ends.push(socket);
  const heard: any[] = [];
  const bytes: Buffer[] = [];
  socket.addEventListener('message', ({ data }) => void (typeof data === 'string' ? heard.push(data === 'pong' ? 'pong' : JSON.parse(data)) : bytes.push(Buffer.from(data as ArrayBuffer))));
  const state = { isOver: false };
  socket.addEventListener('close', () => (state.isOver = true));
  const first = () => until('the first word', () => heard[0]);
  return { socket, heard, bytes, state, first };
}
const numbered = (peer: number, bytes: Uint8Array) => {
  const number = Buffer.alloc(4);
  number.writeUInt32BE(peer);
  return Buffer.concat([number, bytes]);
};

for (const [place, { url }] of Object.entries(places)) {
  test(`${place}: a host and those who talk to it, and nobody hears another`, async () => {
    const [one, two] = [newIdentity(), newIdentity()];
    const early = talk(url, newIdentity(), appPath(one.node));
    expect(await early.first()).toEqual({ op: 'host', online: false });
    const host = talk(url, one, HOST_PATH);
    const other = talk(url, two, HOST_PATH);
    expect([await host.first(), await other.first()]).toEqual([{ op: 'ready' }, { op: 'ready' }]);
    await until('it has come', () => early.heard.some((h) => h.online));
    const late = talk(url, newIdentity(), appPath(one.node));
    expect(await late.first()).toEqual({ op: 'host', online: true });
    const [a, b] = await until('both', () => (host.heard.filter((h) => h.op === 'join').length === 2 ? host.heard.filter((h) => h.op === 'join').map((h) => h.peer as number) : null));
    expect(a).not.toBe(b);

    const large = Buffer.alloc(MOST_BYTES - 4, 7);
    early.socket.send(Buffer.from('from early'));
    late.socket.send(large);
    await until('both messages', () => host.bytes.length === 2);
    expect(host.bytes.map((m) => m.toString('latin1')).sort()).toEqual([numbered(a!, Buffer.from('from early')), numbered(b!, large)].map((m) => m.toString('latin1')).sort());
    host.socket.send(numbered(a!, Buffer.from('to early')));
    host.socket.send(numbered(b!, Buffer.from('to late')));
    // To nobody who is there.
    host.socket.send(numbered(1, Buffer.from('lost')));
    host.socket.send('{');
    host.socket.send('ping');
    await until('the answers', () => early.bytes.length > 0 && late.bytes.length > 0 && host.heard.includes('pong'));
    expect([early.bytes, late.bytes].map((m) => Buffer.concat(m).toString())).toEqual(['to early', 'to late']);
    expect(other.heard).toEqual([{ op: 'ready' }]);
    expect(other.bytes).toEqual([]);

    late.socket.close();
    await until('it is told', () => host.heard.some((h) => h.op === 'leave' && h.peer === b));
    host.socket.send(JSON.stringify({ op: 'drop', peer: a }));
    await until('it is out', () => early.state.isOver);
  }, 20_000);

  test(`${place}: a host that comes again takes its own place, and nobody else can`, async () => {
    const own = newIdentity();
    const host = talk(url, own, HOST_PATH);
    await host.first();
    const app = talk(url, newIdentity(), appPath(own.node));
    await app.first();
    const again = talk(url, own, HOST_PATH);
    await until('the old one is out', () => host.state.isOver);
    await until('the app knows', () => app.heard.length === 3);
    expect(app.heard.map((h) => h.online)).toEqual([true, false, true]);
    expect(again.heard.map((h) => h.op)).toEqual(['ready', 'join']);
    // Somebody else gets a room of their own, however they ask.
    await talk(url, newIdentity(), HOST_PATH).first();
    expect(again.state.isOver).toBe(false);
    again.socket.close();
    await until('it is away', () => app.heard.length === 4);
    expect(app.heard[3]).toEqual({ op: 'host', online: false });
  }, 20_000);

  test(`${place}: only with the key, and with a pass for this place and this moment`, async () => {
    const own = newIdentity();
    expect(await talk(url, own, HOST_PATH, 'x'.repeat(43)).first()).toMatchObject({ op: 'error', code: 'key' });
    const refused = async (protocols: string[]) => {
      const socket = new WebSocket(`${url.replace('http', 'ws')}${HOST_PATH}`, protocols);
      ends.push(socket);
      return JSON.parse(await new Promise((r) => socket.addEventListener('message', ({ data }) => r(String(data)))));
    };
    expect(await refused(['vibeness-relay'])).toMatchObject({ code: 'pass' });
    const passOf = (at: string, key = KEY) => {
      const taken: string[] = [];
      const Real = globalThis.WebSocket;
      globalThis.WebSocket = class { constructor(_: string, p: string[]) { taken.push(...p); } } as never;
      try {
        socketTo({ url, key } satisfies RelayAddress, own, at);
      } finally {
        globalThis.WebSocket = Real;
      }
      return taken;
    };
    // Heard on the way to another room, and with another name in front.
    expect(await refused(passOf(appPath(own.node)))).toMatchObject({ code: 'key' });
    const [name, pass] = passOf(HOST_PATH);
    expect(await refused([name!, pass!.replace(/^[\w-]{43}/, newIdentity().sign.key)])).toMatchObject({ code: 'key' });
    const { now } = Date;
    const real = now();
    Date.now = () => real - 121_000;
    const old = passOf(HOST_PATH);
    Date.now = now;
    expect(await refused(old)).toMatchObject({ code: 'clock', now: expect.any(Number) });
    // Nothing else is there.
    expect((await fetch(url)).status).toBe(200);
    for (const at of ['/x', HOST_PATH, appPath(own.node)]) expect((await fetch(url + at)).status).toBe(404);
  }, 20_000);

  test(`${place}: only so many, and nothing too large`, async () => {
    const own = newIdentity();
    const host = talk(url, own, HOST_PATH);
    await host.first();
    const apps = Array.from({ length: MOST_APPS }, () => talk(url, newIdentity(), appPath(own.node)));
    await Promise.all(apps.map((a) => a.first()));
    expect(await talk(url, newIdentity(), appPath(own.node)).first()).toMatchObject({ op: 'error', code: 'full' });
    apps[0]!.socket.send(new Uint8Array(MOST_BYTES + 500));
    await until('it is out', () => apps[0]!.state.isOver);
    expect(host.bytes).toEqual([]);
    expect(await talk(url, newIdentity(), appPath(own.node)).first()).toMatchObject({ op: 'host', online: true });
  }, 20_000);
}

test('into an account at Cloudflare: what is put there is a relay with our key', async () => {
  const cloudflare = account();
  const said = await putOnCloudflare({ token: TOKEN, key: KEY, code: await built(), replace: false, fetch: cloudflare.fetch });
  expect(said).toEqual({ url: expect.stringMatching(/^https:\/\/vibeness-relay\.relay-\w{10}\.workers\.dev$/) });
  const { metadata, code } = cloudflare.put[0]!;
  expect(metadata).toMatchObject({ migrations: { new_tag: 'v1', steps: [{ new_sqlite_classes: ['HostRoom'] }] }, bindings: [{ type: 'durable_object_namespace', name: 'ROOMS', class_name: 'HostRoom' }, { type: 'secret_text', name: 'RELAY_KEY', text: KEY }] });
  expect(cloudflare.asked.at(-1)).toBe(`POST /accounts/a1/workers/scripts/${SCRIPT}/subdomain`);
  const { url, stop } = await onCloudflare(code, metadata.bindings[1].text);
  expect(await talk(url, newIdentity(), HOST_PATH).first()).toEqual({ op: 'ready' });
  await stop();
}, 20_000);

test('into an account at Cloudflare: several accounts, one that is there, and a token that may not', async () => {
  const one = { token: TOKEN, key: KEY, code: 'x', replace: false };
  const accounts = [{ id: 'a1', name: 'Ann' }, { id: 'b2', name: 'Work' }];
  const two = account({ accounts, subdomain: 'ann' });
  expect(await putOnCloudflare({ ...one, fetch: two.fetch })).toEqual({ accounts });
  expect(two.put).toEqual([]);
  expect(await putOnCloudflare({ ...one, account: 'a1', fetch: two.fetch })).toEqual({ url: `https://${SCRIPT}.ann.workers.dev` });
  expect(two.asked).not.toContain('PUT /accounts/a1/workers/subdomain');
  const has = account({ scripts: [{ id: SCRIPT, migration_tag: 'v1' }], subdomain: 'ann' });
  expect(await putOnCloudflare({ ...one, fetch: has.fetch })).toEqual({ exists: true });
  expect(has.put).toEqual([]);
  await putOnCloudflare({ ...one, replace: true, fetch: has.fetch });
  expect(has.put[0]!.metadata.migrations).toBeUndefined();
  await expect(putOnCloudflare({ ...one, token: 'x'.repeat(40), fetch: has.fetch })).rejects.toThrow('does not allow this with the token');
  await expect(putOnCloudflare({ ...one, token: 'my token' })).rejects.toThrow('not a token');
  await expect(putOnCloudflare({ ...one, fetch: account({ accounts: [] }).fetch })).rejects.toThrow('for no account');
  // Not kept as long as it does not answer, and the token is nowhere.
  const folder = temp();
  // So that nobody outside is asked.
  setNear(`https://${SCRIPT}.ann.workers.dev`, 9);
  const own = new OwnRelay({ folder, identity: newIdentity(), isServer: false, onChange() {} });
  await expect(own.onCloudflare({ ...one, fetch: account({ subdomain: 'ann' }).fetch }, 0)).rejects.toThrow('does not answer yet');
  expect(own.get()).toBeNull();
  drop(folder);
}, 30_000);
