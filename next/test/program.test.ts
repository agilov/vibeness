import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { statusOf } from '../src/base/chat.ts';
import { Program } from '../src/program/program.ts';
import { accept, AGENT, chatFile, chatOf, drop, freePort, linesOf, releases, Remote, temp, textOf, until, writeFeature } from './help.ts';

let folder: string;
let one: string;
let two: string;
let home: string;
let program: Program;
let core: Remote;
let log: string[];

beforeAll(async () => {
  folder = temp();
  ({ one, two } = await releases(folder));
});
afterAll(() => drop(folder));

const begin = async (options: { hangsAfterMs?: number } = {}) => {
  program = new Program({ unsigned: true, home, release: one, port: await freePort(), agent: AGENT, log: (t) => log.push(t), ...options });
  await program.start();
  core = new Remote(program.url, program.token);
};
beforeEach(() => {
  home = temp();
  log = [];
});
afterEach(async () => {
  await program.stop();
  drop(home);
});

const chat = async (text: string) => {
  const id = await core.call<string>('chats.create', { folder: home, title: 'Test' });
  await core.call('chats.send', { chat: id, text });
  return id;
};
const done = (id: string) => until('the answer', () => statusOf(chatOf(home, id)) === 'idle' && chatOf(home, id).messages.length > 1);
/** One writer at a time: the numbers have neither gaps nor repetitions, and the core knows all of them. */
const inOrder = async (id: string) => {
  const lines = linesOf(home, id);
  expect(lines.map((l) => l.n)).toEqual(lines.map((_, i) => i + 1));
  const stop = new AbortController();
  const response = await fetch(`${program.url}/journal?chat=${id}&token=${program.token}`, { signal: stop.signal });
  let text = '';
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    text += new TextDecoder().decode(chunk);
    if (text.includes(`id: ${lines.length}\n`)) break;
  }
  stop.abort();
  expect(text.match(/^id: /gm)).toHaveLength(lines.length);
};
const numbers = (n: number) => Array.from({ length: n }, (_, i) => `${i + 1} `).join('');

test('the core changes while the agent answers, and nothing is lost or doubled', async () => {
  await begin();
  const id = await chat('count 400 4');
  const versions: string[] = [];
  for (const release of [two, one, two]) {
    await until('some of the answer', () => textOf(chatOf(home, id)).length > versions.length * 60 + 20);
    expect(statusOf(chatOf(home, id))).toBe('working');
    expect(await program.use(release)).toBe(true);
    versions.push((await core.states()).hello.version);
  }
  expect(versions).toEqual(['2', '1', '2']);
  await done(id);
  expect(textOf(chatOf(home, id))).toBe(numbers(400));
  // The same agent goes on with the next message.
  await core.call('chats.send', { chat: id, text: 'hello' });
  await until('the second answer', () => textOf(chatOf(home, id)) === 'hello (2)' && statusOf(chatOf(home, id)) === 'idle');
  const seqs = linesOf(home, id).flatMap((l) => l.seq ?? []);
  expect(new Set(seqs).size).toBe(seqs.length);
  await inOrder(id);
}, 20_000);

test('the same when the core is killed', async () => {
  await begin();
  const id = await chat('count 300 4');
  for (let i = 1; i <= 2; i++) {
    await until('some of the answer', () => textOf(chatOf(home, id)).length > i * 80);
    const { pid } = program.running!;
    process.kill(pid, 'SIGKILL');
    await until('another core', () => program.running && program.running.pid !== pid);
  }
  await done(id);
  expect(textOf(chatOf(home, id))).toBe(numbers(300));
  await inOrder(id);
}, 20_000);

test('tools can be called all the time while the core changes', async () => {
  writeFeature(path.join(home, 'user-features'), 'slow', {
    'core.ts': `import { AgentTool, feature } from '@vibeness/sdk';
      export default feature((v) => v.add(AgentTool, { description: '', input: {}, run: () => new Promise((r) => setTimeout(() => r('slowly'), 400)) }, { name: 'call' }));`,
  });
  await begin();
  await accept(core, 'slow');
  const id = await chat('tool slow_call');
  await until('the call', () => chatOf(home, id).messages.at(-1)?.parts.some((p) => p.type === 'tool'));
  // One call is running, and another chat calls without a break.
  const busy = await chat('storm 120');
  for (const release of [two, one, two]) expect(await program.use(release)).toBe(true);
  await done(id);
  expect(textOf(chatOf(home, id))).toBe('slowly');
  expect(statusOf(chatOf(home, busy))).toBe('working');
  await done(busy);
  expect(textOf(chatOf(home, busy))).toBe('120 calls, 0 failed');
}, 20_000);

test('a question of the agent outlives the core', async () => {
  await begin();
  const id = await chat('ask');
  await until('the question', () => statusOf(chatOf(home, id)) === 'asks');
  await program.use(two);
  const [ask] = chatOf(home, id).asks;
  await core.call('chats.answer', { chat: id, rpc: ask!.rpc, option: 'yes' });
  await done(id);
  expect(textOf(chatOf(home, id))).toBe('You said yes');
});

test('a release that does not load changes nothing; one that does not start is undone', async () => {
  await begin();
  const id = await chat('count 200 5');
  const { version } = (await core.states()).hello;
  const bad = path.join(folder, `bad-${Date.now()}`);
  await Bun.$`cp -R ${one} ${bad}`.quiet();
  writeFileSync(path.join(bad, 'core', 'main.js'), 'throw new Error("no")');
  expect(await program.use(bad)).toBe(false);
  writeFileSync(
    path.join(bad, 'core', 'main.js'),
    'process.on("message", () => process.exit(1)); process.send({ type: "prepared" }); setInterval(() => process.send({ type: "alive" }), 100)',
  );
  expect(await program.use(bad)).toBe(false);
  expect((await core.states()).hello.version).toBe(version);
  await done(id);
  expect(textOf(chatOf(home, id))).toBe(numbers(200));
}, 20_000);

test('a line that a crash has cut off is dropped', async () => {
  await begin();
  const id = await chat('hello');
  await done(id);
  await program.stop();
  appendFileSync(chatFile(home, id), '{"n":99,"at":1,"eve');
  await begin();
  await core.call('chats.send', { chat: id, text: 'again' });
  await until('the answer', () => textOf(chatOf(home, id)) === 'again (1)');
});

test('an agent that ends or does not exist says so, once', async () => {
  await begin();
  const id = await chat('crash');
  await until('the end', () => statusOf(chatOf(home, id)) === 'failed');
  expect(chatOf(home, id).messages.at(-1)!.error).toContain('ended (3)');
  await core.call('chats.send', { chat: id, text: 'hello' });
  await until('a new agent', () => textOf(chatOf(home, id)) === 'hello (1)');
  await program.stop();
  program = new Program({ unsigned: true, home, release: one, port: await freePort(), agent: { command: '/does/not/exist', args: [] } });
  await program.start();
  core = new Remote(program.url, program.token);
  const other = await chat('hello');
  await until('the reason', () => statusOf(chatOf(home, other)) === 'failed');
  await Bun.sleep(100);
  expect(linesOf(home, other).filter((l) => l.events.some((e) => e.type === 'start'))).toHaveLength(1);
});

test('a feature with an endless loop leads to safe mode', async () => {
  await begin();
  await core.call('chats.create', { folder: home, title: 'Kept' });
  writeFeature(path.join(home, 'user-features'), 'loop', { 'core.ts': 'export default () => { for (;;) {} };' });
  await until('the new feature', async () => (await core.states())['base.features'].find((f: any) => f.id === 'loop'));
  await program.stop();
  await begin({ hangsAfterMs: 700 });
  void accept(core, 'loop').catch(() => {});
  await until('safe mode', () => program.running?.safe, 15_000);
  const states = await core.states();
  expect(states.hello.safe).toBe(true);
  expect(states['base.chats']).toHaveLength(1);
  // The culprit can be turned off, and then the way out of safe mode stays open.
  await core.call('features.set', { id: 'loop', on: false });
  await core.call('core.restart');
  await until('the normal mode', async () => program.running?.safe === false && (await core.states()));
  expect(JSON.parse(readFileSync(path.join(home, 'release.json'), 'utf8'))).toEqual({ current: one, previous: null });
}, 25_000);

test('a core that no longer listens does not bring down the program', async () => {
  // As in the moment between the end of a core and the word of it.
  const deaf = path.join(folder, `deaf-${Date.now()}`);
  await Bun.$`cp -R ${one} ${deaf}`.quiet();
  writeFileSync(
    path.join(deaf, 'core', 'main.js'),
    'process.on("message", () => { process.send({ type: "live", port: 9 }); setTimeout(() => process.disconnect(), 20); }); process.send({ type: "prepared" }); setTimeout(() => {}, 5_000)',
  );
  program = new Program({ unsigned: true, home, release: deaf, port: await freePort(), agent: AGENT });
  await program.start();
  await Bun.sleep(150);
  expect(program.running).not.toBeNull();
  await program.stop();
});

test('a call that is asked a second time is done once, also by the next core', async () => {
  await begin();
  const call = async (name: string, action: string, args: object) =>
    (await fetch(`${program.url}/call`, { method: 'POST', headers: { 'x-token': program.token, 'x-call': name }, body: JSON.stringify({ action, args }) })).json() as Promise<{ result?: string; error?: string }>;
  const create = () => call('w 1', 'chats.create', { folder: home, title: 'Once' });
  const [a, b] = await Promise.all([create(), create()]);
  expect(a).toEqual(b);
  const refused = await call('w 2', 'chats.send', { chat: 'none', text: 'x' });
  const send = () => call('w 3', 'chats.send', { chat: a.result, text: 'hello' });
  const first = await send();
  expect(await program.use(two)).toBe(true);
  expect(await create()).toEqual(a);
  expect(await send()).toEqual(first);
  expect(await call('w 2', 'chats.send', { chat: 'none', text: 'x' })).toEqual(refused);
  // Another number is another call, and the same one of somebody else, too.
  expect((await call('w 4', 'chats.create', { folder: home, title: 'Twice' })).result).not.toBe(a.result);
  expect((await core.states())['base.chats']).toHaveLength(2);
  await until('the answer', () => statusOf(chatOf(home, a.result!)) === 'idle' && chatOf(home, a.result!).messages.length === 2);
}, 20_000);
