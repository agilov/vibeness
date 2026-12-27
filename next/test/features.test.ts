import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { Core } from '../src/base/core.ts';
import { bunBuild } from '../src/platform/bun-build.ts';
import { AgentProcesses } from '../src/program/agents.ts';
import type { FeatureInfo } from '../src/base/features.ts';
import { statusOf } from '../src/base/chat.ts';
import { buildRelease } from '../scripts/release.ts';
import { AGENT, chatOf, drop, freePort, Remote, temp, textOf, until, writeFeature } from './help.ts';

let release: string;
let home: string;
let stops: Array<() => Promise<unknown>>;
const DESKTOP = JSON.parse(readFileSync(path.join(import.meta.dir, '../products.json'), 'utf8')).desktop as string[];

beforeAll(async () => void (release = await buildRelease(path.join(temp(), 'r'), '1')));
afterAll(() => drop(path.dirname(release)));
beforeEach(() => {
  home = temp();
  stops = [];
});
afterEach(async () => {
  for (const stop of stops) await stop();
  drop(home);
});

async function start({ product = DESKTOP, safe = false } = {}) {
  const port = await freePort();
  const agents = new AgentProcesses();
  const core = new Core({ release, version: '1', home, product, safe, token: 'owner', address: `http://127.0.0.1:${port}`, agents, agent: AGENT, build: bunBuild });
  await core.prepare();
  await core.start();
  const server = http.createServer((req, res) => void core.handle(req, res)).listen(port, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const stop = async () => {
    await core.stop();
    server.closeAllConnections();
    server.close();
    agents.stopAll();
  };
  stops.push(stop);
  const url = `http://127.0.0.1:${port}`;
  const owner = new Remote(url, 'owner');
  const info = async (id: string) => ((await owner.states())['base.features'] as FeatureInfo[]).find((f) => f.id === id);
  const say = async (text: string, chat?: string) => {
    const id = chat ?? (await owner.call<string>('chats.create', { folder: home, title: text }));
    const before = chatOf(home, id).messages.length;
    await owner.call('chats.send', { chat: id, text });
    await until(`an answer to ${text}`, () => chatOf(home, id).messages.length >= before + 2 && statusOf(chatOf(home, id)) === 'idle');
    return { id, answer: textOf(chatOf(home, id)) };
  };
  return { core, owner, url, stop, info, say };
}

/** What an agent and the user notice of the features. */
async function whatIsThere({ owner, say }: Awaited<ReturnType<typeof start>>) {
  const { answer: tools } = await say('tools');
  await owner.call('tasks.add', { title: 'Find me', brief: 'count 2', folder: home });
  await owner.call('notes.add', { text: 'find me too' });
  const found = (await owner.call<Array<{ title: string }>>('search.find', { query: 'find me' })).map((f) => f.title);
  const states = Object.keys(await owner.states()).sort();
  return { tools, found, states };
}

test('1. the order of loading changes nothing', async () => {
  const seen = [];
  const orders = [DESKTOP, [...DESKTOP].reverse(), [...DESKTOP.slice(3), ...DESKTOP.slice(0, 3)]];
  for (const product of orders) {
    const running = await start({ product });
    seen.push(await whatIsThere(running));
    await running.stop();
    drop(home);
    home = temp();
  }
  expect(seen[0]!.tools).toBe('notes_add tasks_propose');
  expect(seen[0]!.found).toEqual(['find me too', 'Find me']);
  expect(seen[1]).toEqual(seen[0]!);
  expect(seen[2]).toEqual(seen[0]!);
});

test('2. every optional feature can be off, and the others work', async () => {
  const running = await start();
  const { owner, info, say } = running;
  for (const id of ['tasks', 'search', 'notes']) {
    await owner.call('features.set', { id, on: false });
    expect(await info(id)).toMatchObject({ on: false, hash: null });
    expect(Object.keys(await owner.states()).some((name) => name.startsWith(`${id}.`))).toBe(false);
    const { answer } = await say('tools');
    expect(answer).toBe({ tasks: 'notes_add', search: 'notes_add tasks_propose', notes: 'tasks_propose' }[id]!);
    for (const [other, action, args] of [['tasks', 'tasks.add', { title: 'x', folder: home }], ['notes', 'notes.add', { text: 'x' }], ['search', 'search.find', { query: 'x' }]] as const) {
      const call = owner.call(action, args);
      if (other === id) await expect(call).rejects.toThrow('There is no action');
      else await call;
    }
    await owner.call('features.set', { id, on: true });
  }
  // Turning off keeps the data.
  expect((await owner.states())['notes.all']).toHaveLength(2);
  // The window cannot go.
  await owner.call('features.set', { id: 'desktop', on: false });
  expect(await info('desktop')).toMatchObject({ on: true });
}, 20_000);

test('3. a broken feature is alone with it', async () => {
  const user = path.join(home, 'user-features');
  writeFeature(user, 'syntax', { 'core.ts': 'export default (' });
  writeFeature(user, 'throws', { 'core.ts': 'export default (v) => { v.state("s", 1); throw new Error("on purpose"); };' });
  writeFeature(user, 'old', { 'core.ts': 'export default () => {};' }, { api: 0 });
  writeFeature(user, 'late', { 'core.ts': 'import { feature, PromptContext } from "@vibeness/sdk"; export default feature((v) => v.add(PromptContext, () => new Promise(() => {})));' });
  writeFeature(user, 'json', { 'core.ts': '' });
  writeFileSync(path.join(user, 'json', 'feature.json'), '{');
  const { owner, info, say } = await start();
  for (const id of ['throws', 'late']) await owner.call('features.accept', { id, origin: 'user' });
  expect((await info('syntax'))!.error).toContain('core.ts:1');
  expect((await info('throws'))!.error).toBe('on purpose');
  expect((await info('old'))!.error).toContain('version 0');
  expect((await info('json'))!.needs).toBe('broken');
  expect(Object.keys(await owner.states())).not.toContain('throws.s');
  // One feature never answers; the message goes out without it.
  expect((await say('context')).answer).toBe('none');
}, 15_000);

test('new code of a user runs after a look, a change after another', async () => {
  const user = path.join(home, 'user-features');
  const tool = (text: string) => ({ 'text.ts': `export const text = ${JSON.stringify(text)};`, 'core.ts': 'import { AgentTool, feature } from "@vibeness/sdk"; import { text } from "./text"; export default feature((v) => v.add(AgentTool, { description: "", input: {}, run: () => text }, { name: "say" }));' });
  const running = await start();
  const { owner, info, say } = running;
  writeFeature(user, 'mine', tool('first'));
  await until('the feature', () => info('mine'));
  expect(await info('mine')).toMatchObject({ on: false, needs: 'new', hash: null });
  expect((await say('tools')).answer).not.toContain('mine_say');
  await owner.call('features.accept', { id: 'mine', origin: 'user' });
  expect((await say('tool mine_say')).answer).toBe('first');
  // Only an imported file changes.
  writeFeature(user, 'mine', tool('second'));
  await until('the change', async () => (await info('mine'))?.needs === 'changed');
  expect((await say('tool mine_say')).answer).toBe('first');
  // Also after a new start.
  await running.stop();
  const again = await start();
  expect((await again.say('tool mine_say')).answer).toBe('first');
  await again.owner.call('features.accept', { id: 'mine', origin: 'user' });
  expect((await again.say('tool mine_say')).answer).toBe('second');
  await again.owner.call('features.free', { id: 'mine', free: true });
  writeFeature(user, 'mine', tool('third'));
  await until('the change at once', async () => (await again.say('tool mine_say')).answer === 'third');
  // Safe mode leaves it out.
  await again.stop();
  expect(await (await start({ safe: true })).info('mine')).toBeUndefined();
}, 20_000);

test('a copy takes the place of the original, with its data, and gives it back', async () => {
  const { owner, info, say } = await start();
  await owner.call('notes.add', { text: 'kept' });
  const copy = await owner.call<string>('features.customize', { id: 'notes' });
  expect(existsSync(path.join(copy, '.base', 'core.ts'))).toBe(true);
  expect(await info('notes')).toMatchObject({ origin: 'user', customized: true, on: true, needs: null });
  const file = path.join(copy, 'core.ts');
  const text = readFileSync(file, 'utf8');
  writeFileSync(file, text.replace("name: 'add' }", "name: 'write' }"));
  await until('the change', async () => (await info('notes'))?.needs === 'changed');
  expect((await say('tools')).answer).toBe('notes_add tasks_propose');
  await owner.call('features.accept', { id: 'notes', origin: 'user' });
  expect((await say('tools')).answer).toBe('notes_write tasks_propose');
  expect((await owner.states())['notes.all']).toEqual(['kept']);
  // A copy that no longer builds goes on as it was approved.
  writeFileSync(file, 'export default (');
  await until('the mistake', async () => (await info('notes'))?.needs === 'broken');
  expect((await say('tools')).answer).toBe('notes_write tasks_propose');
  await owner.call('features.restore', { id: 'notes' });
  expect((await say('tools')).answer).toBe('notes_add tasks_propose');
  expect(await info('notes')).toMatchObject({ origin: 'release', customized: false });
}, 20_000);

test('tasks use everything and import nothing of the core', async () => {
  const { owner, say } = await start();
  const { answer } = await say('tool tasks_propose {"title":"Count","brief":"count 3"}');
  expect(answer).toContain('T1');
  await owner.call('tasks.start', { id: 'T1' });
  const [task] = (await owner.states())['tasks.all'];
  await until('the work', () => textOf(chatOf(home, task.chat)) === '1 2 3 ');
  expect(chatOf(home, task.chat).messages[0]!.context![0]!.text).toContain('“Count”');
  expect((await say('tools', task.chat)).answer).toBe('notes_add tasks_propose tasks_report');
  expect(await owner.call('chats.remove', { chat: task.chat })).toMatchObject({ removed: false, verdict: 'deny' });
  await say('tool tasks_report {"summary":"Counted"}', task.chat);
  expect((await owner.states())['tasks.all'][0]).toMatchObject({ state: 'started', result: 'Counted' });
  await owner.call('tasks.finish', { id: 'T1', state: 'done' });
  expect(await owner.call('chats.remove', { chat: task.chat })).toMatchObject({ removed: true });
  const sources = new Bun.Glob('**/*.{ts,tsx}').scanSync(path.join(import.meta.dir, '../features'));
  for (const name of sources) {
    const text = readFileSync(path.join(import.meta.dir, '../features', name), 'utf8');
    for (const [, from] of text.matchAll(/from '([^']+)'/g)) expect(from).toMatch(/^(react|lucide-react|@vibeness\/(sdk|sdk\/window|ui)|@features\/\w+|\.\/[\w.]+)$/);
  }
});

test('everybody sees only what is theirs', async () => {
  const { core, owner, url } = await start();
  const mine = await owner.call<string>('chats.create', { folder: '/projects/a', title: 'a' });
  const other = await owner.call<string>('chats.create', { folder: '/projects/ab', title: 'ab' });
  await owner.call('notes.add', { text: 'note' });
  const project = new Remote(url, core.admit({ kind: 'project', folder: '/projects/a' }));
  const guest = new Remote(url, core.admit({ kind: 'guest', chat: other }));

  const seen = await project.states();
  expect(seen['base.chats'].map((c: any) => c.id)).toEqual([mine]);
  expect(Object.keys(seen)).not.toContain('tasks.all');
  expect(seen['base.features'].map((f: any) => f.id).sort()).toEqual(['composer', 'feed', 'notes']);
  expect((await guest.states())['base.chats'].map((c: any) => c.id)).toEqual([other]);
  expect(Object.keys(await guest.states())).not.toContain('notes.all');

  for (const [client, action, args] of [
    [project, 'chats.send', { chat: other, text: 'x' }],
    [project, 'chats.create', { folder: '/projects/ab', title: 'x' }],
    [project, 'tasks.add', { title: 'x' }],
    [project, 'features.set', { id: 'notes', on: false }],
    [project, 'chats.remove', { chat: mine }],
    [guest, 'chats.send', { chat: mine, text: 'x' }],
    [guest, 'notes.add', { text: 'x' }],
    [new Remote(url, 'guess'), 'chats.send', { chat: mine, text: 'x' }],
  ] as const)
    await expect(client.call(action, args)).rejects.toThrow();
  const status = async (at: string, init?: RequestInit) => (await fetch(url + at, init)).status;
  expect(await status(`/journal?chat=${other}&token=${project.token}`)).toBe(404);
  expect(await status('/events?token=owner', { headers: { origin: 'https://evil.example' } })).toBe(403);
  expect(await status('/assets/..%2f..%2frelease.json')).toBe(404);
  expect(await status('/mcp/x/y', { method: 'POST', body: '{}' })).toBe(403);
});
