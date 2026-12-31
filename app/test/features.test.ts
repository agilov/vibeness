import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CoreOptions } from '../src/base/core.ts';
import { buildRelease } from '../scripts/release.ts';
import { accept, chatOf, DESKTOP, drop, Remote, repository, startCore, temp, textOf, until, writeFeature } from './help.ts';

let release: string;
let home: string;
let stops: Array<() => Promise<unknown>>;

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

const start = async (options: Partial<CoreOptions> = {}) => {
  const running = await startCore({ release, home, ...options });
  stops.push(running.stop);
  return running;
};

/** What an agent and the user notice of the features. */
async function whatIsThere({ owner, say }: Awaited<ReturnType<typeof start>>) {
  const { answer: tools } = await say('tools');
  await owner.call('tasks.add', { title: 'Find me', brief: 'count 2', folder: repository(path.join(home, 'project')) });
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
  expect(seen[0]!.tools).toBe('notes_add tasks_propose vibeness--delegate_agents vibeness--delegate_start vibeness--delegate_wait vibeness--delegate_stop vibeness--vault_write vibeness--vault_names');
  expect(seen[0]!.found).toEqual(['find me too', 'Find me']);
  expect(seen[1]).toEqual(seen[0]!);
  expect(seen[2]).toEqual(seen[0]!);
});

test('2. every optional feature can be off, and the others work', async () => {
  const running = await start();
  const { owner, info, say } = running;
  const project = repository(path.join(home, 'project'));
  for (const id of ['tasks', 'search', 'notes']) {
    await owner.call('features.set', { id, on: false });
    expect(await info(id)).toMatchObject({ on: false, hash: null });
    expect(Object.keys(await owner.states()).some((name) => name.startsWith(`${id}.`))).toBe(false);
    const { answer } = await say('tools');
    expect(answer).toBe({ tasks: 'notes_add vibeness--delegate_agents vibeness--delegate_start vibeness--delegate_wait vibeness--delegate_stop vibeness--vault_write vibeness--vault_names', search: 'notes_add tasks_propose vibeness--delegate_agents vibeness--delegate_start vibeness--delegate_wait vibeness--delegate_stop vibeness--vault_write vibeness--vault_names', notes: 'tasks_propose vibeness--delegate_agents vibeness--delegate_start vibeness--delegate_wait vibeness--delegate_stop vibeness--vault_write vibeness--vault_names' }[id]!);
    for (const [other, action, args] of [['tasks', 'tasks.add', { title: 'x', brief: 'x', folder: project }], ['notes', 'notes.add', { text: 'x' }], ['search', 'search.find', { query: 'x' }]] as const) {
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
  for (const id of ['throws', 'late']) await accept(owner, id);
  expect((await info('syntax'))!.error).toContain('core.ts:1');
  expect((await info('throws'))!.error).toBe('on purpose');
  expect((await info('old'))!.error).toContain('has to be a version of the API');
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
  await accept(owner, 'mine');
  expect((await say('tool mine_say')).answer).toBe('first');
  // Only an imported file changes.
  writeFeature(user, 'mine', tool('second'));
  await until('the change', async () => (await info('mine'))?.needs === 'changed');
  expect((await say('tool mine_say')).answer).toBe('first');
  // Also after a new start.
  await running.stop();
  const again = await start();
  expect((await again.say('tool mine_say')).answer).toBe('first');
  await accept(again.owner, 'mine');
  expect((await again.say('tool mine_say')).answer).toBe('second');
  await again.owner.call('features.free', { id: 'mine', free: true });
  writeFeature(user, 'mine', tool('third'));
  await until('the change at once', async () => (await again.say('tool mine_say')).answer === 'third');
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
  expect((await say('tools')).answer).toBe('notes_add tasks_propose vibeness--delegate_agents vibeness--delegate_start vibeness--delegate_wait vibeness--delegate_stop vibeness--vault_write vibeness--vault_names');
  await accept(owner, 'notes');
  expect((await say('tools')).answer).toBe('notes_write tasks_propose vibeness--delegate_agents vibeness--delegate_start vibeness--delegate_wait vibeness--delegate_stop vibeness--vault_write vibeness--vault_names');
  expect((await owner.states())['notes.all']).toEqual(['kept']);
  // A copy that no longer builds goes on as it was approved.
  writeFileSync(file, 'export default (');
  await until('the mistake', async () => (await info('notes'))?.needs === 'broken');
  expect((await say('tools')).answer).toBe('notes_write tasks_propose vibeness--delegate_agents vibeness--delegate_start vibeness--delegate_wait vibeness--delegate_stop vibeness--vault_write vibeness--vault_names');
  await owner.call('features.restore', { id: 'notes' });
  expect((await say('tools')).answer).toBe('notes_add tasks_propose vibeness--delegate_agents vibeness--delegate_start vibeness--delegate_wait vibeness--delegate_stop vibeness--vault_write vibeness--vault_names');
  expect(await info('notes')).toMatchObject({ origin: 'release', customized: false });
}, 20_000);

test('tasks use everything and import nothing of the core', async () => {
  const { owner, say } = await start();
  const project = await owner.call<string>('chats.create', { folder: repository(path.join(home, 'project')), title: 'x' });
  const { answer } = await say('tool tasks_propose {"title":"Count","brief":"count 3"}', project);
  expect(answer).toContain('T1');
  await owner.call('tasks.start', { id: 'T1' });
  const [task] = (await owner.states())['tasks.all'];
  await until('the work', () => textOf(chatOf(home, task.chat)) === '1 2 3 ');
  expect(chatOf(home, task.chat).messages[0]!.context![0]!.text).toContain('“Count”');
  expect((await say('tools', task.chat)).answer).toBe('notes_add tasks_report vibeness--delegate_agents vibeness--delegate_start vibeness--delegate_wait vibeness--delegate_stop vibeness--vault_write vibeness--vault_names');
  expect(await owner.call('chats.remove', { chat: task.chat })).toMatchObject({ removed: false, verdict: 'deny' });
  await say('tool tasks_report {"summary":"Counted"}', task.chat);
  expect((await owner.states())['tasks.all'][0]).toMatchObject({ state: 'started', result: { summary: 'Counted' } });
  await owner.call('tasks.drop', { id: 'T1' });
  expect(await owner.call('chats.remove', { chat: task.chat })).toMatchObject({ removed: true });
  const sources = new Bun.Glob('**/*.{ts,tsx}').scanSync(path.join(import.meta.dir, '../features'));
  for (const name of sources) {
    const text = readFileSync(path.join(import.meta.dir, '../features', name), 'utf8');
    for (const [, from] of text.matchAll(/from '([^']+)'/g)) {
      if (/^(node|bun):/.test(from!) && !name.endsWith('.tsx')) continue;
      expect(from).toMatch(/^(react|react-dom|lucide-react|@vibeness\/(sdk(\/window)?(\/internal)?|sdk\/window\/preview|ui|markdown|terminal)|\.\/[\w.-]+)$/);
    }
  }
  // Node is only in the core.
  const uses = (file: string): string[] =>
    [...readFileSync(file, 'utf8').matchAll(/^(?:import|export) (?!type ).*from '([^']+)'/gm)].flatMap(([, from]) => [from!, ...(from!.startsWith('./') ? uses(path.join(path.dirname(file), from!)) : [])]);
  for (const name of new Bun.Glob('*/ui.tsx').scanSync(path.join(import.meta.dir, '../features')))
    expect(uses(path.join(import.meta.dir, '../features', name)).filter((from) => from.startsWith('node:'))).toEqual([]);
});

test('everybody sees only what is theirs', async () => {
  const { core, owner, url } = await start();
  const mine = await owner.call<string>('chats.create', { folder: '/projects/a', title: 'a' });
  const other = await owner.call<string>('chats.create', { folder: '/projects/ab', title: 'ab' });
  await owner.call('notes.add', { text: 'note' });
  const project = new Remote(url, core.admit({ kind: 'project', folder: '/projects/a' }));

  const seen = await project.states();
  expect(seen['base.chats'].map((c: any) => c.id)).toEqual([mine]);
  expect(Object.keys(seen)).not.toContain('tasks.all');
  expect(seen['base.features'].map((f: any) => f.id).sort()).toEqual(['changes', 'choices', 'composer', 'feed', 'moves', 'notes', 'voice']);

  for (const [client, action, args] of [
    [project, 'chats.send', { chat: other, text: 'x' }],
    [project, 'chats.create', { folder: '/projects/ab', title: 'x' }],
    [project, 'tasks.add', { title: 'x' }],
    [project, 'features.set', { id: 'notes', on: false }],
    [project, 'chats.remove', { chat: mine }],
    [new Remote(url, 'guess'), 'chats.send', { chat: mine, text: 'x' }],
  ] as const)
    await expect(client.call(action, args)).rejects.toThrow();
  const status = async (at: string, init?: RequestInit) => (await fetch(url + at, init)).status;
  expect(await status(`/journal?chat=${other}&token=${project.token}`)).toBe(404);
  expect(await status('/events?token=owner', { headers: { origin: 'https://evil.example' } })).toBe(403);
  expect(await status('/assets/..%2f..%2frelease.json')).toBe(404);
  expect(await status('/mcp/x/y', { method: 'POST', body: '{}' })).toBe(403);
});

test('every feature of the release can be copied and built again', async () => {
  const { owner } = await start();
  for (const id of DESKTOP) await owner.call('features.customize', { id });
  const infos = (await owner.states())['base.features'];
  expect(infos.filter((f: any) => f.error || f.needs || !f.customized)).toEqual([]);
}, 20_000);
