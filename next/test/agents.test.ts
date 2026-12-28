import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import { statusOf } from '../src/base/chat.ts';
import type { AgentInfo } from '../src/base/core.ts';
import { accept, AGENT, chatOf, drop, linesOf, Remote, startCore, temp, textOf, until, writeFeature } from './help.ts';

let folder: string;
let release: string;
let home: string;
let stop: (() => Promise<unknown>) | null = null;
beforeAll(async () => void (release = await buildRelease(path.join((folder = temp()), 'r'), '1')));
afterAll(() => drop(folder));
beforeEach(() => void (home = temp()));
afterEach(async () => {
  await stop?.();
  stop = null;
  drop(home);
});

async function begin(...options: string[]) {
  await stop?.();
  const agent = { ...AGENT, args: [...AGENT.args, '--memory', path.join(home, 'memory.json'), '--can', 'resume', ...options], careful: { mode: 'ask' } };
  const running = await startCore({ release, home, agent });
  ({ stop } = running);
  return running;
}
const agentsOf = async (client: Remote) => (await client.states())['base.agents'] as AgentInfo[];
/** An agent as a feature brings it. */
const agent = (command: string) => ({
  'core.ts': `import { AgentKind, feature } from '@vibeness/sdk';
    export default feature((v) => v.add(AgentKind, { title: 'Mine', command: () => (${command}) }, { name: 'agent' }));`,
});
const fake = (...args: string[]) => JSON.stringify({ command: AGENT.command, args: [...AGENT.args, '--memory', path.join(home, 'mine.json'), '--can', 'resume', ...args] });

test('an agent comes with a feature, and goes with it', async () => {
  const { owner, say } = await begin();
  writeFeature(path.join(home, 'user-features'), 'mine', agent(fake('--offers', 'config')));
  await accept(owner, 'mine');
  const agents = await agentsOf(owner);
  expect(agents.map((a) => a.id)).toEqual(['base.custom', 'claude.agent', 'codex.agent', 'antigravity.agent', 'mine.agent']);
  const chat = await owner.call<string>('chats.create', { folder: home, title: 'x', agent: 'mine.agent' });
  expect((await say('settings', chat)).answer).toBe('small low ask');
  await owner.call('features.set', { id: 'mine', on: false });
  // What runs goes on. Without its process it cannot come back.
  expect((await say('still here', chat)).answer).toBe('still here (2)');
  await owner.call('chats.send', { chat, text: 'crash' });
  await until('the end', () => statusOf(chatOf(home, chat)) === 'failed');
  await owner.call('chats.send', { chat, text: 'hello' });
  await until('the reason', () => chatOf(home, chat).messages.at(-1)?.error?.includes('mine.agent'));
  expect(chatOf(home, chat)).toMatchObject({ waiting: [], run: null });
  await owner.call('features.set', { id: 'mine', on: true });
  expect((await say('remember', chat)).answer).toBe('settings|still here|crash|remember');
  await expect(owner.call('chats.create', { folder: home, title: 'x', agent: 'nobody' })).rejects.toThrow('nobody');
});

test('a program that is not installed is said to be missing', async () => {
  const { owner } = await begin();
  writeFeature(path.join(home, 'user-features'), 'mine', agent("{ missing: 'Install Mine first' }"));
  writeFeature(path.join(home, 'user-features'), 'throws', agent("(() => { throw new Error('oops'); })()"));
  for (const id of ['mine', 'throws']) await accept(owner, id);
  const agents = await agentsOf(owner);
  expect(agents.find((a) => a.id === 'mine.agent')).toMatchObject({ title: 'Mine', missing: 'Install Mine first' });
  expect(agents.find((a) => a.id === 'throws.agent')).toMatchObject({ missing: 'oops' });
  const chat = await owner.call<string>('chats.create', { folder: home, title: 'x', agent: 'mine.agent' });
  await owner.call('chats.send', { chat, text: 'hello' });
  await until('the reason', () => chatOf(home, chat).messages.at(-1)?.error === 'Install Mine first');
});

for (const offers of ['config', 'old'] as const)
  test(`model and mode are chosen, stay, and come back (${offers})`, async () => {
    const first = await begin('--offers', offers);
    const chat = await first.owner.call<string>('chats.create', { folder: home, title: 'x', wants: { model: 'big' } });
    expect((await first.say('settings', chat)).answer).toBe('big low ask');
    expect(chatOf(home, chat).options.map((o) => [o.kind, o.current])).toEqual(
      offers === 'config' ? [['model', 'big'], ['effort', 'low'], ['mode', 'ask']] : [['model', 'big'], ['mode', 'ask']],
    );
    await first.owner.call('chats.configure', { chat, option: 'mode', value: 'free' });
    await until('the mode', () => chatOf(home, chat).options.find((o) => o.id === 'mode')?.current === 'free');
    expect((await first.say('settings', chat)).answer).toBe('big low free');
    // A new process begins with what it likes, and is told again.
    const again = await begin('--offers', offers);
    expect((await again.say('settings', chat)).answer).toBe('big low free');
    // The window knows what there is to choose before the first message of a new chat.
    expect((await agentsOf(again.owner))[0]!.options.map((o) => o.kind)).toEqual(offers === 'config' ? ['model', 'effort', 'mode'] : ['model', 'mode']);
    // What the agent changes itself is no choice of the user.
    await again.say('mode ask', chat);
    expect(chatOf(home, chat).options.find((o) => o.id === 'mode')?.current).toBe('ask');
    expect((await again.say('settings', chat)).answer).toBe('big low ask');
  });

test('a choice that is refused is shown, and the message goes out all the same', async () => {
  const { owner, say } = await begin('--offers', 'config');
  const chat = await owner.call<string>('chats.create', { folder: home, title: 'x', wants: { model: 'broken', effort: 'high', colour: 'red' } });
  expect((await say('settings', chat)).answer).toBe('small high ask');
  expect(chatOf(home, chat).options[0]).toMatchObject({ current: 'small', refused: 'Not in your plan' });
  await say('more', chat);
  const tries = linesOf(home, chat).flatMap((l) => l.events).filter((e) => e.type === 'out' && e.what === 'option');
  expect(tries).toHaveLength(2);
  // Another choice is another try.
  await owner.call('chats.configure', { chat, option: 'model', value: 'big' });
  await until('the model', () => chatOf(home, chat).options[0]!.current === 'big');
  expect(chatOf(home, chat).options[0]!.refused).toBeUndefined();
});

test('who may choose what', async () => {
  const { core, owner, url, say } = await begin('--offers', 'config');
  const { id: chat } = await say('hello');
  const project = new Remote(url, core.admit({ kind: 'project', folder: home }));
  const other = await owner.call<string>('chats.create', { folder: home, title: 'x', from: { kind: 'guest', site: 'https://example.com' } });
  const guest = new Remote(url, core.admit({ kind: 'guest', chat: other }));
  await expect(project.call('chats.configure', { chat, option: 'model', value: 'big' })).rejects.toThrow('chat of the owner');
  const own = await project.call<string>('chats.create', { folder: home, title: 'x' });
  await say('hello', own);
  await project.call('chats.configure', { chat: own, option: 'model', value: 'big' });
  for (const [client, option, value] of [[project, 'mode', 'free'], [project, 'unknown', 'x'], [guest, 'model', 'small'], [guest, 'mode', 'free']] as const)
    await expect(client.call('chats.configure', { chat: client === guest ? other : own, option, value })).rejects.toThrow('owner');
  for (const wants of [{ mode: 'free' }, { unknown: 'x' }]) await expect(project.call('chats.create', { folder: home, title: 'x', wants })).rejects.toThrow('owner');
  await project.call('chats.create', { folder: home, title: 'x', wants: { model: 'big' } });
  expect((await say('settings', own)).answer).toBe('big low ask');
  expect(await agentsOf(guest)).toEqual([]);
  expect(await agentsOf(owner)).not.toEqual([]);
});
