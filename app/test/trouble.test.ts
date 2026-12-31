import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import { statusOf } from '../src/base/chat.ts';
import { bunBuild } from '../src/platform/bun-build.ts';
import { Program } from '../src/program/program.ts';
import { accept, AGENT, chatOf, drop, freePort, infoOf, linesOf, Remote, saying, startCore, temp, until, writeFeature } from './help.ts';

let folder: string;
let release: string;
let home: string;
let user: string;
let stop: (() => Promise<unknown>) | null = null;
beforeAll(async () => void (release = await buildRelease(path.join((folder = temp()), 'r'), '1')));
afterAll(() => drop(folder));
beforeEach(() => void (user = path.join((home = temp()), 'user-features')));
afterEach(async () => {
  await stop?.();
  stop = null;
  drop(home);
});

test('a timer that fails shows at its feature, and the core lives', async () => {
  const program = new Program({ home, release, port: await freePort(), agent: AGENT });
  await program.start();
  stop = () => program.stop();
  const core = new Remote(program.url, program.token);
  const timer = (body: string) => ({ 'core.ts': `export default (v) => { const n = v.state('n', 0); v.every(40, ${body}); };` });
  writeFeature(user, 'sync', timer("() => { n.set(n.get() + 1); throw new Error('at once'); }"));
  writeFeature(user, 'later', timer("async () => { await 0; n.set(n.get() + 1); throw new Error('later on'); }"));
  for (const id of ['sync', 'later']) await accept(core, id);
  await until('the errors', async () => (await infoOf(core, 'sync'))?.error === 'at once' && (await infoOf(core, 'later'))?.error === 'later on');
  await until('the timers to go on', async () => ((await core.states())['sync.n'] ?? 0) > 3);
  expect(program.running).toMatchObject({ safe: false });
  // Another start of the feature begins without the error.
  await core.call('features.set', { id: 'sync', on: false });
  expect(await infoOf(core, 'sync')).toMatchObject({ on: false, error: null });
}, 10_000);

test('safe mode shows features of the user, does not run them, and they can be turned off', async () => {
  writeFeature(user, 'mine', saying("'x'"));
  writeFeature(user, 'fresh', saying("'x'"));
  const before = await startCore({ release, home });
  await accept(before.owner, 'mine');
  await before.owner.call('features.customize', { id: 'notes' });
  await before.stop();
  const running = await startCore({ release, home, safe: true });
  ({ stop } = running);
  const { owner, info, say } = running;
  expect((await owner.states()).hello.safe).toBe(true);
  expect(await info('mine')).toMatchObject({ on: true, paused: true, hash: null });
  expect(await info('fresh')).toMatchObject({ on: false, needs: 'new', paused: true, hash: null });
  expect(await info('notes')).toMatchObject({ customized: true, paused: true, on: true, hash: expect.any(String) });
  expect((await say('tools')).answer).toBe('notes_add tasks_propose vibeness--delegate_agents vibeness--delegate_start vibeness--delegate_wait vibeness--delegate_stop vibeness--vault_write vibeness--vault_names');
  await owner.call('features.set', { id: 'mine', on: false });
  expect(await info('mine')).toMatchObject({ on: false });
  await running.stop();
  const after = await startCore({ release, home });
  ({ stop } = after);
  expect(await after.info('mine')).toMatchObject({ on: false, paused: false });
});

test('a slow update does not undo what came after it', async () => {
  let builds = 0;
  let done = false;
  const running = await startCore({
    release,
    home,
    build: async (at, aliases) => {
      if (!at.endsWith('/mine') || ++builds > 1) return bunBuild(at, aliases);
      await Bun.sleep(600);
      done = true;
      return bunBuild(at, aliases);
    },
  });
  ({ stop } = running);
  writeFeature(user, 'mine', saying("'x'"));
  await until('the slow build', () => builds === 1);
  await running.owner.call('features.set', { id: 'tasks', on: false });
  await until('the slow update', () => done);
  await Bun.sleep(100);
  expect(await running.info('tasks')).toMatchObject({ on: false, hash: null });
  expect(Object.keys(await running.owner.states())).not.toContain('tasks.all');
});

test('no error of a feature ends the core, wherever it comes from', async () => {
  const program = new Program({ home, release, port: await freePort(), agent: AGENT });
  await program.start();
  stop = () => program.stop();
  const core = new Remote(program.url, program.token);
  const { pid } = program.running!;
  const ways = {
    timeout: "setTimeout(() => { throw new Error('timeout'); }, 10)",
    promise: "void (async () => { await 0; throw new Error('promise'); })()",
    api: "void v.chats.send('nobody', 'x')",
    listener: "v.chats.list.subscribe(() => { throw new Error('listener'); })",
  };
  for (const [id, code] of Object.entries(ways)) {
    writeFeature(user, id, { 'core.ts': `export default (v) => { ${code}; };` });
    await accept(core, id);
  }
  await core.call('chats.create', { folder: home, title: 'x' });
  for (const [id, error] of [['timeout', 'timeout'], ['promise', 'promise'], ['api', 'There is no such chat'], ['listener', 'listener']] as const)
    await until(`the error of ${id}`, async () => (await infoOf(core, id))?.error === error, 3_000);
  expect((await core.states())['base.chats']).toHaveLength(1);
  expect(program.running).toMatchObject({ pid, safe: false });
}, 20_000);

const SILENT = { command: 'sleep', args: ['60'] };

test('an agent that says nothing at its start can be stopped', async () => {
  const running = await startCore({ release, home, agent: SILENT });
  ({ stop } = running);
  const { owner } = running;
  const chat = await owner.call<string>('chats.create', { folder: home, title: 'x' });
  for (const text of ['one', 'two']) {
    await owner.call('chats.send', { chat, text });
    expect(statusOf(chatOf(home, chat))).toBe('working');
    const run = chatOf(home, chat).run!.id;
    await owner.call('chats.stop', { chat });
    expect(chatOf(home, chat)).toMatchObject({ run: null, waiting: [] });
    expect(statusOf(chatOf(home, chat))).not.toBe('working');
    expect(await running.core.chats['options'].agents.has(run)).toBe(false);
  }
  // Nothing goes on by itself.
  await Bun.sleep(50);
  expect(linesOf(home, chat).filter((l) => l.events.some((e) => e.type === 'start'))).toHaveLength(2);
});

test('and is given up after a while', async () => {
  const running = await startCore({ release, home, agent: SILENT, startWithinMs: 300 });
  ({ stop } = running);
  const chat = await running.owner.call<string>('chats.create', { folder: home, title: 'x' });
  await running.owner.call('chats.send', { chat, text: 'hello' });
  await until('the end', () => statusOf(chatOf(home, chat)) === 'failed', 2_000);
  expect(chatOf(home, chat).messages.at(-1)!.error).toContain('did not start');
});
