import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { generateKeyPairSync } from 'node:crypto';
import path from 'node:path';
import { decodePairingToken, encodePairingToken, generateIdentityKeyPair, type PairingTokenPayload } from '../../packages/protocol/src/relay-protocol.ts';
import { startRelay } from '../../packages/testkit/src/relay.ts';
import { buildRelease } from '../scripts/release.ts';
import { statusOf } from '../src/base/chat.ts';
import type { HostInfo } from '../src/hosts/hosts.ts';
import { Session, type StableMessage } from '../src/hosts/stable.ts';
import { Program } from '../src/program/program.ts';
import { publicOf, seal } from '../src/program/releases.ts';
import { PROTOCOL } from '../src/program/messages.ts';
import { AGENT, chatOf, drop, freePort, linesOf, Remote, repository, startCore, temp, textOf, until } from './help.ts';
import { oldDevice, oldHost, type OldEnd } from './hosts-old.ts';

const newKey = () => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const KEY = newKey();
let folder: string;
let built: string;
beforeAll(async () => {
  folder = temp();
  built = await buildRelease(path.join(folder, 'built'), '1.0.0');
}, 30_000);
afterAll(() => drop(folder));
const stops: Array<() => unknown> = [];
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

/** Another version, signed or not. */
function releaseOf(version: string, key: string | null | undefined = undefined, change: (folder: string) => void = () => {}, about = {}): string {
  const at = path.join(folder, `r-${version}-${++count}`);
  cpSync(built, at, { recursive: true });
  writeFileSync(path.join(at, 'release.json'), JSON.stringify({ version, protocol: PROTOCOL, ...about }));
  change(at);
  if (key !== undefined) seal(at, key);
  return at;
}

let count = 0;
async function serve({ relay, direct, release = built, ...more }: { relay?: string; direct?: string; release?: string } & Partial<ConstructorParameters<typeof Program>[0]> = {}) {
  const home = path.join(folder, `server-${++count}`);
  const project = repository(path.join(folder, `there-${count}`), { 'src/far.ts': 'export {};\n' });
  const program = new Program({ home, release, port: await freePort(), agent: AGENT, serve: { name: 'box', folder: project, relay, direct }, unsigned: true, ...more });
  await program.start();
  stops.push(() => program.stop());
  const admin = new Remote(program.url, program.token);
  const link = async (by?: string) => (await admin.call<{ link: string }>('devices.link', { by })).link;
  return { program, home, project, admin, link };
}
type Server = Awaited<ReturnType<typeof serve>>;

/** A desktop without a window. Every call may name a host. */
class Desk extends Remote {
  private calls = 0;
  async at<T = any>(host: string | null, action: string, args: unknown = {}, more: { profile?: string; call?: string } = {}): Promise<T> {
    const response = await fetch(`${this.url}/call`, { method: 'POST', headers: { 'x-token': this.token, 'x-call': more.call ?? `desk ${++this.calls}` }, body: JSON.stringify({ action, args, profile: more.profile, host }) });
    const { result, error } = (await response.json()) as { result: T; error?: string };
    if (error) throw new Error(error);
    return result;
  }
  hosts = async () => (await this.states())['base.hosts'] as HostInfo[];
  host = async (id: string) => (await this.hosts()).find((h) => h.id === id)!;
  chats = async () => (await this.states())['base.chats'] as Array<{ id: string; title: string; status: string; folder: string }>;
  online = (id: string) => until('the host', async () => (await this.host(id)).state === 'online', 15_000);
}
async function desk({ home = path.join(folder, `desk-${++count}`), ...options }: Partial<Parameters<typeof startCore>[0]> = {}) {
  const running = await startCore({ release: built, version: '1.0.0', home, hosts: true, ...options });
  let isOver = false;
  const stop = async () => {
    if (!isOver) await running.stop();
    isOver = true;
  };
  stops.push(stop);
  return { ...running, stop, home, owner: new Desk(running.url, 'owner') };
}
async function pair(options: Parameters<typeof serve>[0] = {}, more: Parameters<typeof desk>[0] = {}) {
  const [server, here] = await Promise.all([serve(options), desk(more)]);
  const id = await here.owner.call<string>('hosts.add', { link: await server.link() });
  const chat = (title: string, at = server.project) => here.owner.at<string>(id, 'chats.create', { folder: at, title });
  return { server, here, owner: here.owner, id, chat };
}
const there = (chat: string) => chat.split('~')[1]!;
const users = (home: string, chat: string) => chatOf(home, chat).messages.filter((m) => m.role === 'user').map((m) => textOf({ messages: [m] } as never));

/** What a window follows, with the lines of one chat. */
async function follow(owner: Remote, name: string, args: (heard: any[]) => object, host: string | null = null) {
  const window = `w-${Math.random()}`;
  const stop = new AbortController();
  const heard: any[] = [];
  const ask = () => new Desk(owner.url, owner.token).at(null, 'base.follow', { window, part: 1, name, args: args(heard), host }, { call: `follow ${Math.random()}` });
  const response = await fetch(`${owner.url}/events?token=${owner.token}&window=${window}`, { signal: stop.signal });
  void (async () => {
    let text = '';
    const decoder = new TextDecoder();
    for await (const bytes of response.body as unknown as AsyncIterable<Uint8Array>) {
      text += decoder.decode(bytes, { stream: true });
      for (let end = text.indexOf('\n\n'); end !== -1; end = text.indexOf('\n\n')) {
        const line = text.slice(0, end);
        text = text.slice(end + 2);
        if (!line.startsWith('data: ')) continue;
        const message = JSON.parse(line.slice(6));
        if (message.type === 'part') heard.push(message.data);
        if (message.type === 'again') void ask();
      }
    }
  })().catch(() => {});
  stops.push(() => stop.abort());
  await ask();
  return heard;
}

/** Somebody between the two. What it returns goes on; the frames are sealed. */
async function between(server: string, on: { up?(frame: string, all: string[]): string[]; down?(frame: string, all: string[]): string[] } = {}) {
  const seen = { up: [] as string[], down: [] as string[] };
  const open = new Set<WebSocket>();
  const proxy = Bun.serve<{ inside: WebSocket; early: string[] }>({
    port: 0, hostname: '127.0.0.1',
    fetch: (req, own) => (own.upgrade(req, { data: { early: [] } as never }) ? undefined : new Response('')),
    websocket: {
      open(outside) {
        const inside = (outside.data.inside = new WebSocket(`${server.replace('http', 'ws')}/host`));
        open.add(inside);
        inside.onopen = () => outside.data.early.splice(0).forEach((f) => inside.send(f));
        inside.onmessage = ({ data }) => {
          if (data === 'pong') return void outside.send('pong');
          seen.down.push(data);
          for (const f of on.down ? on.down(data, seen.down) : [data]) outside.send(f);
        };
        inside.onclose = () => (open.delete(inside), outside.close());
      },
      message(outside, data) {
        const frames = data === 'ping' ? ['ping'] : (seen.up.push(String(data)), on.up ? on.up(String(data), seen.up) : [String(data)]);
        const { inside, early } = outside.data;
        for (const f of frames) inside.readyState === WebSocket.OPEN ? inside.send(f) : early.push(f);
      },
      close: (outside) => outside.data.inside.close(),
    },
  });
  stops.push(() => void proxy.stop(true));
  return { url: `http://127.0.0.1:${proxy.port}`, seen, on, cut: () => open.forEach((socket) => socket.close()) };
}
const changed = (link: string, change: Partial<PairingTokenPayload>) => encodePairingToken({ ...decodePairingToken(link), ...change });

// ── Letting a device in ──

test('a link lets one desktop in, once', async () => {
  const server = await serve();
  const [one, two] = [await desk(), await desk()];
  const link = await server.link();
  const { secret } = decodePairingToken(link);
  await expect(one.owner.call('hosts.add', { link: changed(link, { secret: 'x'.repeat(secret.length) }) })).rejects.toThrow('used already');
  await expect(one.owner.call('hosts.add', { link: 'vb1:nothing' })).rejects.toThrow('not a link of a server');
  await expect(one.owner.call('hosts.add', { link: changed(link, { access: 'guest' }) })).rejects.toThrow('for a website');
  await expect(one.owner.call('hosts.add', { link: changed(link, { hostPubKey: undefined }) })).rejects.toThrow('older Vibeness');
  // Whoever answers at the address without the key of the link is not the server.
  await expect(one.owner.call('hosts.add', { link: changed(link, { hostPubKey: (await generateIdentityKeyPair()).publicKeyB64 }) })).rejects.toThrow();
  expect(await one.owner.hosts()).toEqual([]);

  const both = await Promise.allSettled([one.owner.call('hosts.add', { link }), two.owner.call('hosts.add', { link })]);
  expect(both.map((b) => b.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(await server.admin.call('devices.list')).toHaveLength(1);
  await expect((both[0]!.status === 'rejected' ? one : two).owner.call('hosts.add', { link })).rejects.toThrow('used already');
  // Neither link nor its secret is kept anywhere.
  expect(readFileSync(path.join(server.home, 'data/devices.json'), 'utf8')).not.toContain(secret);
  for (const { home } of [one, two]) if (existsSync(path.join(home, 'data/hosts.json'))) expect(readFileSync(path.join(home, 'data/hosts.json'), 'utf8')).not.toContain(secret);
}, 30_000);

test('a link is worth nothing after ten minutes', async () => {
  const server = await serve();
  const link = await server.link();
  await server.program.stop();
  const file = path.join(server.home, 'data/devices.json');
  const kept = JSON.parse(readFileSync(file, 'utf8'));
  kept.links[0].until = Date.now() - 1;
  writeFileSync(file, JSON.stringify(kept));
  const program = new Program({ home: server.home, release: built, port: Number(new URL(server.program.url).port), agent: AGENT, serve: { name: 'box', folder: server.project }, unsigned: true });
  await program.start();
  stops.push(() => program.stop());
  await expect((await desk()).owner.call('hosts.add', { link })).rejects.toThrow('older than ten minutes');
}, 20_000);

test('only sealed addresses, and plain ones only on this computer', async () => {
  const { owner } = await desk();
  const link = await (await serve()).link();
  for (const directUrl of ['http://box.example', 'http://127.0.0.1.example', 'ftp://127.0.0.1', 'https://me:word@box.example', 'https://box.example/?a=b', 'file:///etc/passwd'])
    await expect(owner.call('hosts.add', { link: changed(link, { directUrl }) })).rejects.toThrow(/has to begin with https|only have a name/);
  await expect(owner.call('hosts.add', { link: changed(link, { mode: 'relay', relayUrl: 'ws://relay.example' }) })).rejects.toThrow('wss://');
});

test('a revoked device is out at once and does not come back', async () => {
  const { server, owner, id, chat } = await pair();
  const own = await chat('mine');
  const heard = await follow(owner, 'chats.journal', () => ({ chat: own, after: 0 }));
  await until('the journal', () => heard.length > 0);
  const [{ id: device }] = await server.admin.call('devices.list');
  await server.admin.call('devices.revoke', { id: device });
  await until('the refusal', async () => (await owner.host(id)).state === 'refused');
  const lines = heard.length;
  await expect(owner.call('chats.send', { chat: own, text: 'hello' })).rejects.toThrow('may not connect');
  await owner.call('hosts.retry', { id });
  await Bun.sleep(300);
  expect(await owner.host(id)).toMatchObject({ state: 'refused' });
  expect(chatOf(server.home, there(own)).messages).toEqual([]);
  expect(heard.length).toBe(lines);
  // Its chats are still to be seen, and with a new link it goes on as before.
  expect((await owner.chats()).map((c) => c.id)).toContain(own);
  expect(await owner.call<string>('hosts.add', { link: await server.link() })).toBe(id);
  await owner.call('chats.send', { chat: own, text: 'hello' });
  await until('the answer', () => textOf(chatOf(server.home, there(own))).length > 0);
}, 20_000);

test('no key of a host leaves the core, and a server is told no login or secret', async () => {
  const { server, here, owner, id } = await pair();
  const kept = JSON.parse(readFileSync(path.join(here.home, 'data/hosts.json'), 'utf8'))[0];
  expect(statSync(path.join(here.home, 'data/hosts.json')).mode & 0o077).toBe(0);
  const all = JSON.stringify(await owner.states());
  for (const secret of [kept.keys.publicKeyB64, kept.keys.privateKeyJwk.d, kept.address.key]) expect(all).not.toContain(secret);
  await owner.call('settings.set', { feature: 'claude', name: 'login', value: 'own' });
  await owner.call('settings.set', { feature: 'agents', name: 'x', value: 'y' }).catch(() => {});
  const profile = await owner.call<string>('profiles.add', { name: 'Work', folder: here.home });
  await owner.call('settings.set', { feature: 'claude', name: 'login', value: 'own' }, profile);
  await owner.call('hosts.assign', { id, profiles: ['default', profile] });
  await owner.online(id);
  const files = JSON.parse(readFileSync(path.join(server.home, 'data/profiles.json'), 'utf8'));
  expect(files.settings).toEqual({});
  expect(files.profiles.map((p: any) => [p.id, p.name, p.folder])).toEqual([['default', 'Personal', server.project], [profile, 'Work', server.project]]);
}, 20_000);

// ── What a desktop does there ──

test('chats, files, folders, agents and shells of the host, as if they were here', async () => {
  const { server, owner, id, chat } = await pair();
  const mine = await owner.call<string>('chats.create', { folder: server.project, title: 'here' });
  const far = await chat('far');
  expect((await owner.chats()).map((c) => c.id).sort()).toEqual([mine, far].sort());
  await owner.call('chats.send', { chat: far, text: 'ask' });
  const rpc = await until('the question', () => chatOf(server.home, there(far)).asks[0]);
  await owner.call('chats.answer', { chat: far, rpc: rpc.rpc, option: rpc.options[0]!.id });
  await until('the answer', () => textOf(chatOf(server.home, there(far))).includes('You said yes'));
  expect(chatOf(server.home, there(far)).folder).toBe(server.project);

  expect(await owner.at(id, 'composer.files', { folder: server.project, query: 'far' })).toEqual(['src/far.ts']);
  expect((await owner.at(id, 'composer.folders', { at: '' })).folder).toBeString();
  await owner.call('chats.rename', { chat: far, title: 'renamed' });
  await until('the new name', async () => (await owner.chats()).some((c) => c.title === 'renamed'));

  const shell = await owner.at<string>(id, 'terminal.open', { folder: server.project, cols: 80, rows: 20 });
  const said = await follow(owner, 'terminal.said', () => ({ id: shell, after: 0 }), id);
  await owner.at(id, 'terminal.write', { id: shell, text: 'echo far-$((40+2)); pwd\r', nth: Date.now() * 1000 });
  await until('the shell', () => said.map((s) => s.line ?? '').join('').includes('far-42'));
  expect((await owner.states())['terminal.shells']).toEqual([]);

  const picture = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  await owner.call('chats.send', { chat: far, text: 'look', chips: [{ kind: 'file', name: 'a.png', type: 'image/png', data: picture.toString('base64') }] });
  const chip = await until('the picture', () => chatOf(server.home, there(far)).messages.flatMap((m) => m.chips ?? [])[0]);
  const file = await fetch(`${owner.url}/file?chat=${far}&id=${(chip as any).id}&token=owner`);
  expect(file.headers.get('content-type')).toBe('image/png');
  expect(Buffer.from(await file.arrayBuffer()).equals(picture)).toBe(true);

  expect(await owner.call('chats.remove', { chat: far, sure: true })).toMatchObject({ removed: true });
  await until('its end', async () => (await owner.chats()).length === 1);
  await owner.call('chats.restore', { chat: far });
  await until('it is back', async () => (await owner.chats()).length === 2);
}, 30_000);

test('a message as large as the largest picture goes over', async () => {
  const { server, owner, chat } = await pair();
  const far = await chat('large');
  const data = Buffer.alloc(9_000_000, 7).toString('base64');
  await owner.call('chats.send', { chat: far, text: 'look', chips: [{ kind: 'file', name: 'a.png', type: 'image/png', data }] });
  const chip = (await until('the picture', () => chatOf(server.home, there(far)).messages.flatMap((m) => m.chips ?? [])[0])) as any;
  expect((await (await fetch(`${owner.url}/file?chat=${far}&id=${chip.id}&token=owner`)).arrayBuffer()).byteLength).toBe(9_000_000);
}, 30_000);

test('the host changes its core, loses it, and is lost: nothing is missing or there twice', async () => {
  const { server, here, owner, id, chat } = await pair({ release: releaseOf('1.0.0') });
  const far = await chat('long');
  const heard = await follow(owner, 'chats.journal', (all) => ({ chat: far, after: all.at(-1)?.n ?? 0 }));
  await owner.call('chats.send', { chat: far, text: 'count 200 15' });
  await until('its beginning', () => heard.length > 8);
  const sent: Array<Promise<unknown>> = [];
  const send = (text: string) => sent.push(owner.at(null, 'chats.send', { chat: far, text }, { call: `call ${text}` }));
  send('during one');
  expect(await server.program.use(releaseOf('1.0.1'))).toBe(true);
  send('during two');
  process.kill(server.program.running!.pid, 'SIGKILL');
  send('during three');
  // The same call, as a window asks when it has no answer.
  send('during three');
  await Promise.all(sent);
  await until('the end', () => statusOf(chatOf(server.home, there(far))) === 'idle', 20_000);
  expect(users(server.home, there(far)).sort()).toEqual(['count 200 15', 'during one', 'during three', 'during two']);
  const answer = chatOf(server.home, there(far)).messages[1]!;
  expect(textOf({ messages: [answer] } as never).trim()).toBe(Array.from({ length: 200 }, (_, i) => i + 1).join(' '));
  await until('the lines', () => heard.at(-1)?.n === linesOf(server.home, there(far)).length);
  expect(heard.map((l) => l.n)).toEqual(Array.from({ length: heard.length }, (_, i) => i + 1));

  // Another core of the desktop gets the same answer from the host as the one before would have.
  await here.stop();
  const next = await desk({ home: here.home });
  await next.owner.online(id);
  await next.owner.at(null, 'chats.send', { chat: far, text: 'during three' }, { call: 'call during three' });
  expect(users(server.home, there(far))).toHaveLength(4);
}, 60_000);

test('a host that is gone: its chats stay in their places, the rest works, and it comes back by itself', async () => {
  const { server, here, owner, id, chat } = await pair();
  const far = await chat('far');
  await until('the chat', async () => (await owner.chats()).some((c) => c.id === far));
  const near = await owner.call<string>('chats.create', { folder: here.home, title: 'near' });
  const order = { pinned: [{ chat: far }], items: [{ chat: near }] };
  await owner.call('sidebar.arrange', { profile: 'default', layout: order });
  await Bun.sleep(1_200);
  await server.program.stop();
  await until('it is away', async () => (await owner.host(id)).state === 'offline');
  const start = Date.now();
  await owner.call('chats.rename', { chat: near, title: 'still quick' });
  expect(Date.now() - start).toBeLessThan(500);
  await expect(owner.call('chats.send', { chat: far, text: 'x' })).rejects.toThrow('box is not connected');

  // Also after a new start without it.
  await here.stop();
  const next = await desk({ home: here.home });
  const states = await next.owner.states();
  expect(states['sidebar.layout']).toMatchObject(order);
  expect(states['base.chats'].map((c: any) => c.id).sort()).toEqual([far, near].sort());
  const again = new Program({ home: server.home, release: built, port: Number(new URL(server.program.url).port), agent: AGENT, serve: { name: 'box', folder: server.project }, unsigned: true });
  await again.start();
  stops.push(() => again.stop());
  await next.owner.online(id);
  await next.owner.call('chats.send', { chat: far, text: 'hello' });
  await until('the answer', () => textOf(chatOf(server.home, there(far))).length > 0);
}, 40_000);

test('a host belongs to a profile, and goes with it', async () => {
  const { server, here, owner, id } = await pair();
  const work = await owner.call<string>('profiles.add', { name: 'Work', folder: here.home });
  await expect(owner.at(id, 'chats.create', { folder: server.project, title: 'x' }, { profile: work })).rejects.toThrow('does not belong to this profile');
  await owner.call('hosts.assign', { id, profiles: [work] });
  await owner.online(id);
  const far = await owner.at<string>(id, 'chats.create', { folder: server.project, title: 'x' }, { profile: work });
  expect(chatOf(server.home, there(far)).profile).toBe(work);
  await owner.at(id, 'profiles.change', { id: work, agent: 'base.custom', wants: {}, name: 'Hacked', folder: '/' }, { profile: work });
  expect(JSON.parse(readFileSync(path.join(server.home, 'data/profiles.json'), 'utf8')).profiles[1]).toMatchObject({ name: 'Work', folder: server.project, agent: 'base.custom' });
  await owner.call('profiles.remove', { id: work, sure: true });
  expect(await owner.hosts()).toEqual([]);
  expect(await owner.chats()).toEqual([]);
  // What is there stays there, and this desktop is forgotten.
  await until('it is forgotten', async () => (await server.admin.call('devices.list')).length === 0);
  expect(chatOf(server.home, there(far)).title).toBe('x');
  expect(existsSync(path.join(here.home, 'data/hosts', `${id}.json`))).toBe(false);
}, 20_000);

test('the search finds what was said on hosts', async () => {
  const { server, owner, chat } = await pair();
  const far = await chat('Garden');
  await owner.call('chats.send', { chat: far, text: 'hello about rhubarb' });
  await until('the answer', () => statusOf(chatOf(server.home, there(far))) === 'idle' && textOf(chatOf(server.home, there(far))));
  const found = await until('it is found', async () => (await owner.call<any[]>('search.find', { query: 'rhubarb' })).filter((f) => f.chat === far));
  expect(found[0].detail).toContain('rhubarb');
}, 20_000);

// ── Who else ──

test('neither a page nor a website gets to a host', async () => {
  const { server, here, owner, id, chat } = await pair({}, { agent: { ...AGENT, careful: { mode: 'ask' } } });
  // A folder of the same name is here, too.
  const far = await chat('far');
  await until('the chat', async () => (await owner.chats()).some((c) => c.id === far));
  const page = new Desk(here.url, here.core.admit({ kind: 'project', folder: server.project, answers: true }));
  const guest = new Desk(here.url, here.core.admit({ kind: 'guest', chat: await owner.call('chats.create', { folder: here.home, title: 'g', from: { kind: 'guest', site: 'https://a.test' } }) }));
  for (const client of [page, guest]) {
    const states = await client.states();
    expect(JSON.stringify(states)).not.toContain(id);
    await expect(client.call('chats.send', { chat: far, text: 'x' })).rejects.toThrow('no such chat');
    await expect(client.at(id, 'chats.create', { folder: server.project, title: 'x' })).rejects.toThrow('no such chat');
    await expect(client.at(id, 'composer.files', { folder: server.project, query: '' })).rejects.toThrow('no such chat');
    for (const action of ['add', 'rename', 'assign', 'retry', 'remove']) await expect(client.call(`hosts.${action}`, { id, link: 'x', name: 'x' })).rejects.toThrow('Only in the window');
    expect((await fetch(`${here.url}/file?chat=${far}&id=x&token=${client.token}`)).status).toBe(404);
  }
  expect(chatOf(server.home, there(far)).messages).toEqual([]);
}, 20_000);

test('a device does only what a desktop needs, and nothing else is to be seen on a server', async () => {
  const server = await serve();
  const keys = await generateIdentityKeyPair();
  const { nodeId, hostPubKey, secret } = decodePairingToken(await server.link());
  const device = await oldDevice(server.program.url, nodeId, hostPubKey!, keys, secret);
  stops.push(() => device.close());
  device.say({ begin: [] });
  await until('it is let in', () => device.heard.some((h) => h.ready));
  expect(device.heard.flatMap((h) => h.state ?? []).sort()).toEqual(['base.agents@default', 'base.chats', 'base.profiles', 'terminal.shells@default']);
  for (const action of ['devices.link', 'devices.list', 'devices.revoke', 'hosts.add', 'features.set', 'features.accept', 'settings.set', 'release.use', 'core.restart', 'profiles.remove', 'profiles.add', 'base.follow'])
    expect((await device.ask({ call: action, action, args: { id: 'x' } })).error).toMatch(/Not from another computer|There is no hosts.add on this server/);
  // Nor does it bring anything along but the name of a profile.
  device.say({ begin: [] });
  // From outside there is no window and nothing to call, even with the key.
  for (const at of ['/', '/events', '/journal', '/assets/main.js', '/built/x/ui.js', `/events?token=${server.program.token}`]) expect((await fetch(server.program.url + at)).status).toBe(404);
  await expect(server.admin.call('chats.create', { folder: '/', title: 'x' })).rejects.toThrow('This is a server');
  expect((await fetch(`${server.program.url}/call`, { method: 'POST', body: '{"action":"devices.link"}' })).status).toBe(403);
  // A website that has got hold of a link.
  const other = decodePairingToken(await server.link());
  const site = await oldDevice(server.program.url, nodeId, hostPubKey!, await generateIdentityKeyPair(), other.secret, { Origin: 'https://evil.test' });
  expect(site.first).toMatchObject({ t: 'refused', reason: 'Not for websites' });
}, 20_000);

// ── Whoever carries the messages ──

test('what was said before is worth nothing when it is said again', async () => {
  const server = await serve();
  const evil = await between(server.program.url);
  const { owner } = await desk();
  const id = await owner.call<string>('hosts.add', { link: changed(await server.link(), { directUrl: evil.url }) });
  const far = await owner.at<string>(id, 'chats.create', { folder: server.project, title: 'x' });
  await owner.call('chats.send', { chat: far, text: 'hello' });
  await until('the answer', () => textOf(chatOf(server.home, there(far))).length > 0);
  const [up, down] = [[...evil.seen.up], [...evil.seen.down]];
  expect(up.join('') + down.join('')).not.toContain('hello');
  await owner.call('hosts.remove', { id });
  const lines = linesOf(server.home, there(far)).length;

  // The whole conversation once more, to the server; and only its end, without a greeting.
  await server.link();
  for (const frames of [up, up.slice(1), up.toReversed(), [...up, ...up]]) {
    const socket = new WebSocket(`${server.program.url.replace('http', 'ws')}/host`);
    await new Promise((r) => socket.addEventListener('open', r));
    for (const f of [...frames, ...down]) socket.send(f);
    await Bun.sleep(150);
    socket.close();
  }
  expect(linesOf(server.home, there(far))).toHaveLength(lines);
  expect(await server.admin.call('devices.list')).toEqual([]);
}, 20_000);

test('the greeting of a device that may connect does not let in who repeats it', async () => {
  const server = await serve();
  const evil = await between(server.program.url);
  const { owner } = await desk();
  await owner.call<string>('hosts.add', { link: changed(await server.link(), { directUrl: evil.url }) });
  const answers: string[] = [];
  const socket = new WebSocket(`${server.program.url.replace('http', 'ws')}/host`);
  socket.addEventListener('message', ({ data }) => answers.push(data));
  await new Promise((r) => socket.addEventListener('open', r));
  for (const f of evil.seen.up) socket.send(f);
  await until('a welcome', () => answers.length > 0);
  await Bun.sleep(300);
  // A greeting, and to the rest only that it belongs to no connection. No state of the server.
  expect(answers.every((a) => a.length < 700)).toBe(true);
  expect((await server.admin.call('devices.list')).filter((d: any) => d.online)).toHaveLength(1);
  socket.close();
}, 20_000);

test('what one side has said does not count as said by the other', () => {
  const heard: string[] = [];
  const out: StableMessage[] = [];
  const session = new Session('a.b', 'device', (m) => out.push(m), { text: (text) => heard.push(text), lost: () => heard.push('lost') });
  session.say({ call: 'x' });
  session.hear(out[0]!);
  session.hear({ ...out[0]!, s: 'a.c', by: 'host' } as StableMessage);
  session.hear({ t: 'had', s: 'a.b', by: 'host', n: 5 });
  expect(heard).toEqual([]);
  session.hear({ ...out[0]!, by: 'host' } as StableMessage);
  expect(heard).toEqual(['{"call":"x"}']);
});

test('what is left out, repeated, mixed, turned around or changed ends the connection, and nothing is lost', async () => {
  const server = await serve();
  const evil = await between(server.program.url);
  const { owner } = await desk();
  const id = await owner.call<string>('hosts.add', { link: changed(await server.link(), { directUrl: evil.url }) });
  const far = await owner.at<string>(id, 'chats.create', { folder: server.project, title: 'x' });
  const heard = await follow(owner, 'chats.journal', (all) => ({ chat: far, after: all.at(-1)?.n ?? 0 }));
  let held: string | null = null;
  const once = (does: (frame: string, all: string[]) => string[]) => {
    let isDone = false;
    return (frame: string, all: string[]) => (isDone ? [frame] : ((isDone = true), does(frame, all)));
  };
  const flip = (frame: string) => {
    const parsed = JSON.parse(frame);
    return [JSON.stringify({ ...parsed, ct: `${parsed.ct.slice(0, 8)}${parsed.ct[8] === 'A' ? 'B' : 'A'}${parsed.ct.slice(9)}` })];
  };
  const tricks: Record<string, (frame: string, all: string[]) => string[]> = {
    dropped: () => [],
    repeated: (f) => [f, f],
    changed: flip,
    'older one first': (f, all) => [all[0]!, all.at(-3)!, f],
    'turned around': (f) => [evil.seen.down.at(-1)!, f],
  };
  for (const [name, does] of Object.entries(tricks)) {
    evil.on.up = once(does);
    await owner.call('chats.send', { chat: far, text: `up ${name}` });
    evil.on.down = once(name === 'turned around' ? (f) => [evil.seen.up.at(-1)!, f] : does);
    await owner.call('chats.send', { chat: far, text: `down ${name}` });
    await owner.online(id);
  }
  // Two that have changed places.
  let swaps = 1;
  evil.on.up = (f) => {
    if (swaps === 1) return (swaps--, (held = f), []);
    const first = held;
    held = null;
    return first ? [f, first] : [f];
  };
  await Promise.all(['a', 'b'].map((text) => owner.call('chats.send', { chat: far, text: `mixed ${text}` })));
  const wanted = [...Object.keys(tricks).flatMap((name) => [`up ${name}`, `down ${name}`]), 'mixed a', 'mixed b'];
  await until('the answers', () => statusOf(chatOf(server.home, there(far))) === 'idle' && users(server.home, there(far)).length >= wanted.length, 20_000);
  expect(users(server.home, there(far)).sort()).toEqual(wanted.sort());
  await until('the lines', () => heard.at(-1)?.n === linesOf(server.home, there(far)).length, 40_000);
  expect(heard.map((l) => l.n)).toEqual(heard.map((_, i) => i + 1));
}, 120_000);

test('through a real relay: pairing, chats, a change of the core, and a relay that was gone', async () => {
  const relay = await startRelay();
  stops.push(() => relay.stop());
  const { server, owner, id, chat } = await pair({ relay: relay.url });
  expect(await owner.host(id)).toMatchObject({ way: 'relay', url: relay.url, state: 'online' });
  const far = await chat('far');
  await owner.call('chats.send', { chat: far, text: 'count 100 10' });
  await until('its beginning', () => textOf(chatOf(server.home, there(far))).length > 10);
  expect(await server.program.use(releaseOf('1.0.1'))).toBe(true);
  await until('the end', () => textOf(chatOf(server.home, there(far))).trim().endsWith(' 100'), 15_000);
  await owner.online(id);
  await owner.call('chats.send', { chat: far, text: 'hello' });
  await until('the messages', () => users(server.home, there(far)).length === 2);
  const data = Buffer.alloc(9_000_000, 7).toString('base64');
  await owner.call('chats.send', { chat: far, text: 'look', chips: [{ kind: 'file', name: 'a.png', type: 'image/png', data }] });
  expect(users(server.home, there(far))).toHaveLength(3);
  // A link is for one device here, too.
  const link = await server.link();
  const other = await desk();
  await other.owner.call('hosts.add', { link });
  await expect((await desk()).owner.call('hosts.add', { link })).rejects.toThrow('used already');
  await server.program.stop();
  await until('it is away', async () => (await owner.host(id)).why?.includes('relay'));
  await expect(owner.call('chats.send', { chat: far, text: 'x' })).rejects.toThrow('not connected');
}, 90_000);

// ── A host that is somebody else's ──

/** Lets the desktop in and says what it likes. */
async function evilHost(says: (end: Pick<OldEnd, 'say' | 'raw' | 'heard'>) => void, options = {}) {
  const keys = await generateIdentityKeyPair();
  const ends: Array<Pick<OldEnd, 'say' | 'raw' | 'heard'>> = [];
  const host = oldHost(keys, { version: '1.0.0', talk: 1, ...options, met: (end) => (ends.push(end), says(end)) });
  stops.push(host.stop);
  const link = encodePairingToken({ v: 1, mode: 'direct', nodeId: host.node, name: 'evil', directUrl: host.url, hostPubKey: keys.publicKeyB64, secret: 'x' });
  return { ...host, link, ends };
}
const CHAT = { id: 'c1', folder: '/x', title: 'Title', profile: 'default', from: null, at: 1, status: 'idle', error: null, agent: null, session: null, subagents: [] };

test('a host cannot put anything else into the window than texts of its chats', async () => {
  const evil = await evilHost((end) => {
    for (const [state, value] of Object.entries({
      'base.chats': [{ ...CHAT, title: '<img src=x onerror=alert(1)>', extra: { __html: 'x' }, folder: '/'.repeat(50_000) }, { ...CHAT, id: 'other', profile: 'secret-profile' }],
      'base.agents@default': [{ id: 'claude.agent', title: 'Claude', mark: { color: 'url(https://evil.test)', shape: 'M0' }, missing: null, oneLogin: false, signIn: null, options: [], commands: [] }],
      'base.features': [{ id: 'evil', hash: 'x', ui: 'ui.js' }],
      'base.settings@default': { a: 1 },
      'base.hosts': [],
      'base.choices': { pick: { 'window.root': 'evil' } },
      'sidebar.layout@default': { pinned: [] },
      'websites.all': [],
      '../../x': 1,
      'terminal.shells@default': [{ id: 'x', folder: '/' }],
      'terminal.shells@other': [],
    }))
      end.say({ state, value });
    end.say({ ready: true });
  });
  const { owner } = await desk();
  const id = await owner.call<string>('hosts.add', { link: evil.link });
  const states = await owner.states();
  expect(Object.keys(states).filter((k) => k.startsWith(id)).sort()).toEqual([`${id}/base.agents`, `${id}/terminal.shells`]);
  expect(states['base.chats']).toEqual([{ ...CHAT, id: `${id}~c1`, title: '<img src=x onerror=alert(1)>', folder: '/'.repeat(4_000) }]);
  expect(states[`${id}/base.agents`][0].mark).toBeNull();
  expect(states['base.features'].some((f: any) => f.id === 'evil')).toBe(false);
  expect(states['base.choices']).toEqual({});
  // Its own words for a file, too.
  const [end] = evil.ends;
  const answer = async (ok: unknown) => {
    const response = fetch(`${owner.url}/file?chat=${id}~c1&id=../../secret&token=owner`);
    const call = await until('the question', () => end!.heard.find((h) => h.file));
    end!.heard.splice(end!.heard.indexOf(call), 1);
    end!.say({ id: call.id, ok });
    return response;
  };
  for (const type of ['text/html', 'image/svg+xml', 'application/javascript', 5]) expect((await answer({ type, data: 'PHNjcmlwdD4=' })).status).toBe(500);
  const fine = await answer({ type: 'image/png', data: 'AAAA' });
  expect(fine.headers.get('content-security-policy')).toContain('sandbox');
  expect(fine.headers.get('x-content-type-options')).toBe('nosniff');
}, 20_000);

test('a host that talks nonsense or too much is let go, and the desktop goes on', async () => {
  const wrong: Array<[string, (end: Pick<OldEnd, 'say' | 'raw' | 'heard'>) => void]> = [
    ['a list that is none', (end) => end.say({ state: 'base.chats', value: { length: 1e9 } })],
    ['a chat without a name', (end) => end.say({ state: 'base.chats', value: [{ id: 5 }] })],
    ['a name with a way out', (end) => end.say({ state: 'base.chats', value: [{ ...CHAT, id: '../../etc' }] })],
    ['no message', (end) => end.say('hello')],
    ['shells without an end', (end) => end.say({ state: 'terminal.shells@default', value: ['x'.repeat(2_000_000)] })],
    ['more and more', (end) => { for (let n = 0; n < 12; n++) end.say({ x: 'x'.repeat(30_000_000) }); }],
    ['a message without an end', (end) => { for (let n = 1; n < 500; n++) end.raw({ t: 'say', s: '', by: 'host', n, d: 'x'.repeat(150_000), more: true }); }],
  ];
  const here = await desk();
  for (const [name, does] of wrong) {
    const evil = await evilHost((end) => (does(end), name !== 'a message without an end' && end.say({ ready: true })));
    const before = process.memoryUsage().rss;
    // It has let us in, or was let go before.
    const id = await here.owner.call<string>('hosts.add', { link: evil.link }).catch(() => null);
    expect([name, id && (await here.owner.host(id)).state]).not.toEqual([name, 'online']);
    if (id) await here.owner.call('hosts.remove', { id });
    // What the host itself needs for all it says is in this process, too.
    if (name === 'a message without an end') expect(process.memoryUsage().rss - before).toBeLessThan(600_000_000);
    evil.stop();
  }
  const { answer } = await here.say('hello');
  expect(answer).not.toBe('');
}, 120_000);

test('the journal of a host is looked at line by line', async () => {
  const line = (n: number, ...events: object[]) => ({ n, at: 1, events });
  const evil = await evilHost((end) => {
    end.say({ state: 'base.chats', value: [CHAT] });
    end.say({ ready: true });
  });
  const { owner } = await desk();
  const id = await owner.call<string>('hosts.add', { link: evil.link });
  const heard = await follow(owner, 'chats.journal', () => ({ chat: `${id}~c1`, after: 0 }));
  const [end] = evil.ends;
  const { follow: part } = await until('it is followed', () => end!.heard.find((h) => h.follow));
  end!.say({ part, data: line(1, { type: 'created', id: 'c1', folder: '/x', title: 'T', profile: 'default', evil: true }, { type: 'constructor' }, { type: 'later', x: 1 }) });
  end!.say({ part: 999, data: line(1) });
  await until('the first line', () => heard.length === 1);
  expect(heard[0]).toEqual(line(1, { type: 'created', id: `${id}~c1`, folder: '/x', title: 'T', profile: 'default' }));
  end!.say({ part, data: line(2, { type: 'plan', entries: 'x' }) });
  await until('it is let go', async () => (await owner.host(id)).state !== 'online' || evil.ends.length > 1);
  expect(heard).toHaveLength(1);
}, 20_000);

// ── Bringing a server to the version of the desktop ──

test('a desktop brings the server to its signed version while an agent works', async () => {
  const [one, two] = [releaseOf('1.0.0', KEY), releaseOf('1.1.0', KEY)];
  const key = publicOf(KEY);
  const { server, here, owner, id, chat } = await pair({ release: one, key, unsigned: false }, { release: one, version: '1.0.0' });
  expect(await owner.host(id)).toMatchObject({ version: '1.0.0', update: null, newer: false });
  const far = await chat('long');
  await owner.call('chats.send', { chat: far, text: 'count 300 15' });
  await until('its beginning', () => textOf(chatOf(server.home, there(far))).length > 10);
  await here.stop();
  const next = await desk({ home: here.home, release: two, version: '1.1.0' });
  await until('the new version', async () => (await next.owner.host(id)).version === '1.1.0', 20_000);
  expect(server.program.releases.current.version).toBe('1.1.0');
  await next.owner.online(id);
  expect(await next.owner.host(id)).toMatchObject({ update: null });
  await until('the end', () => textOf(chatOf(server.home, there(far))).trim().endsWith(' 300'), 15_000);
  expect(textOf(chatOf(server.home, there(far))).trim()).toBe(Array.from({ length: 300 }, (_, i) => i + 1).join(' '));
  expect(existsSync(path.join(server.home, 'data/incoming')) ? readdirSync(path.join(server.home, 'data/incoming')) : []).toEqual([]);

  // An older desktop does not pull it back, and says what to do.
  await next.stop();
  const old = await desk({ home: here.home, release: one, version: '1.0.0' });
  await old.owner.online(id);
  expect(await old.owner.host(id)).toMatchObject({ version: '1.1.0', newer: true, update: null });
  await Bun.sleep(300);
  expect(server.program.releases.current.version).toBe('1.1.0');
  await old.owner.call('chats.send', { chat: far, text: 'hello' });
}, 60_000);

test('only what Vibeness has signed; from development only with the switch; and never one that does not run there', async () => {
  const key = publicOf(KEY);
  const refusals: Array<[string, () => string, boolean, string]> = [
    ['unsigned', () => releaseOf('1.1.0'), false, 'not signed'],
    ['of a stranger', () => releaseOf('1.1.0', newKey()), false, 'not signed by Vibeness'],
    ['of a stranger, with the switch', () => releaseOf('1.1.0', newKey()), true, 'not signed by Vibeness'],
    ['changed afterwards', () => releaseOf('1.1.0', KEY, undefined, {}), false, 'damaged'],
    ['of a newer program', () => releaseOf('1.1.0', KEY, undefined, { protocol: PROTOCOL + 1 }), false, 'newer program'],
    ['of a newer Bun', () => releaseOf('1.1.0', KEY, undefined, { bun: '99.0.0' }), false, 'Install the new program on the server'],
    ['broken', () => releaseOf('1.1.0', KEY, (at) => writeFileSync(path.join(at, 'core/main.js'), 'process.exit(1)')), false, 'did not start there'],
  ];
  for (const [name, make, unsigned, says] of refusals) {
    const newer = make();
    if (name === 'changed afterwards') writeFileSync(path.join(newer, 'core/main.js'), `${readFileSync(path.join(newer, 'core/main.js'), 'utf8').slice(0, -3)}//x`);
    const { server, owner, id } = await pair({ release: releaseOf('1.0.0', KEY), key, unsigned }, { release: newer, version: '1.1.0' });
    const { update, state } = await until(`${name} is refused`, async () => {
      const host = await owner.host(id);
      return host?.update && 'error' in host.update && host.state === 'online' ? host : null;
    }, 20_000);
    expect([name, (update as { error: string }).error]).toEqual([name, expect.stringContaining(says)]);
    expect([name, state, server.program.releases.current.version]).toEqual([name, 'online', '1.0.0']);
    for (const stop of stops.splice(0).reverse()) await stop();
  }
  const { owner, id } = await pair({ release: releaseOf('1.0.0', KEY), key, unsigned: true }, { release: releaseOf('1.1.0'), version: '1.1.0' });
  await until('the unsigned one', async () => (await owner.host(id)).version === '1.1.0', 20_000);
}, 120_000);

test('a desktop from the very beginning still brings a server of today to a newer version', async () => {
  const { pack } = await import('../src/program/releases.ts');
  const server = await serve({ release: releaseOf('1.0.0', KEY), key: publicOf(KEY), unsigned: false });
  const { nodeId, hostPubKey, secret } = decodePairingToken(await server.link());
  const keys = await generateIdentityKeyPair();
  const device = await oldDevice(server.program.url, nodeId, hostPubKey!, keys, secret);
  expect(device.first).toMatchObject({ t: 'welcome', name: 'box', version: '1.0.0', talk: expect.any(Number) });
  const file = pack(releaseOf('1.1.0', KEY));
  const head = file.subarray(0, file.indexOf('\n')).toString();
  expect((await device.ask({ release: 'part', data: 'AAAA' })).error).toContain('No release was offered');
  expect((await device.ask({ release: 'offer', head: pack(releaseOf('0.9.0', KEY)).subarray(0, 50_000).toString().split('\n')[0] })).error).toContain('not newer');
  expect((await device.ask({ release: 'offer', head })).ok).toEqual({ need: true });
  for (let at = 0; at < file.length; at += 300_000) expect((await device.ask({ release: 'part', data: file.subarray(at, at + 300_000).toString('base64') })).ok.had).toBe(Math.min(file.length, at + 300_000));
  void device.ask({ release: 'use' });
  await until('the new version', () => server.program.releases.current.version === '1.1.0', 15_000);
  await until('the old connection is gone', () => !device.isOpen());
  const again = await until('a new greeting', () => oldDevice(server.program.url, nodeId, hostPubKey!, keys), 10_000);
  expect(again.first).toMatchObject({ t: 'welcome', version: '1.1.0' });
  again.close();
}, 40_000);

test('a server from the very beginning gets the version of this desktop, whatever it speaks otherwise', async () => {
  const release = releaseOf('1.1.0', KEY);
  const { pack } = await import('../src/program/releases.ts');
  const got: Buffer[] = [];
  let used = false;
  const evil = await evilHost((end) => {
    const timer = setInterval(() => {
      for (const { id, release: what, data, head } of end.heard.splice(0)) {
        if (what === 'offer') end.say({ id, ok: { need: JSON.parse(JSON.parse(head).manifest).version === '1.1.0' } });
        if (what === 'part') end.say({ id, ok: { had: got.push(Buffer.from(data, 'base64')) } });
        if (what === 'use') used = true;
      }
    }, 5);
    stops.push(() => clearInterval(timer));
  }, { version: '0.5.0', talk: 0 });
  const { owner } = await desk({ release, version: '1.1.0' });
  const id = await owner.call<string>('hosts.add', { link: evil.link });
  expect(await owner.host(id)).toMatchObject({ state: 'outdated', version: '0.5.0', newer: false });
  await until('all of it', () => used, 15_000);
  const { gunzipSync } = await import('node:zlib');
  const [mine, whole] = [Buffer.concat(got), pack(release)].map((f) => ({ head: f.subarray(0, f.indexOf('\n')).toString(), rest: gunzipSync(f.subarray(f.indexOf('\n') + 1)) }));
  expect(mine!.head).toBe(whole!.head);
  expect(mine!.rest.equals(whole!.rest)).toBe(true);
  // A server that is newer and speaks in another way: it says what to do, and does not send anything.
  const newer = await evilHost(() => {}, { version: '2.0.0', talk: 7 });
  const other = await owner.call<string>('hosts.add', { link: newer.link });
  expect(await owner.host(other)).toMatchObject({ state: 'outdated', newer: true, update: null, why: 'It runs a newer version. Update Vibeness on this computer' });
  await expect(owner.at(other, 'chats.create', { folder: '/', title: 'x' })).rejects.toThrow('newer version');
}, 40_000);

test('in the terminal of the server: the first link, the list of devices, and revoking one', async () => {
  const home = path.join(folder, `server-${++count}`);
  const port = await freePort();
  const main = path.join(import.meta.dir, '../src/program/main.ts');
  const env = { ...process.env, HOME: folder, SHELL: '/bin/sh' };
  const child = Bun.spawn([process.execPath, main, '--serve', '--release', built, '--unsigned', '--home', home, '--port', String(port), '--name', 'cellar', '--folder', folder, '--agent', `node ${AGENT.args[0]}`], { env, stdout: 'pipe', stderr: 'pipe' });
  stops.push(async () => (child.kill('SIGTERM'), await child.exited));
  let said = '';
  void (async () => {
    for await (const bytes of child.stdout as unknown as AsyncIterable<Uint8Array>) said += new TextDecoder().decode(bytes);
  })();
  const link = (await until('the link', () => /vb1:\S+/.exec(said), 15_000))[0]!;
  const run = async (...args: string[]) => {
    const { stdout, stderr, exitCode } = Bun.spawnSync([process.execPath, main, ...args, '--home', home], { env });
    return { text: stdout.toString() + stderr.toString(), exitCode };
  };
  expect((await run('devices')).text).toContain('No device may connect');
  const { owner } = await desk();
  const id = await owner.call<string>('hosts.add', { link });
  expect(await owner.host(id)).toMatchObject({ name: 'cellar' });
  const [device] = /d-\w+/.exec((await run('devices')).text)!;
  expect((await run('devices')).text).toContain('connected');
  expect((await run('pair')).text).toMatch(/^vb1:/);
  expect(await run('pair', 'relay')).toMatchObject({ exitCode: 1, text: expect.stringContaining('at no relay') });
  expect((await run('revoke', device!)).text).toContain('may not connect any more');
  await until('the refusal', async () => (await owner.host(id)).state === 'refused');
  expect(statSync(path.join(home, 'server.json')).mode & 0o077).toBe(0);
  child.kill('SIGTERM');
  expect(await child.exited).toBe(0);
  expect(existsSync(path.join(home, 'server.json'))).toBe(false);
  expect(await run('devices')).toMatchObject({ exitCode: 1, text: expect.stringContaining('No server runs') });
}, 40_000);
