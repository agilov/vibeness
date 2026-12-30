import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import { statusOf } from '../src/base/chat.ts';
import { accept, AGENT, chatOf, drop, newLogin, Remote, startCore, temp, textOf, until, writeFeature } from './help.ts';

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

/** An agent whose login is a folder, and which remembers in it what was said. */
const MINE = {
  'core.ts': `import { AgentKind, feature, loginIn } from '@vibeness/sdk/internal';
    const { env, login } = loginIn('MEMORY', '.no-such-login', []);
    export default feature((v) => v.add(AgentKind, { title: 'Mine', env, login, careful: { mode: 'ask' }, command: () => (${JSON.stringify({ command: AGENT.command, args: [...AGENT.args, '--memory-in', 'MEMORY', '--can', 'resume', '--offers', 'config'] })}) }, { name: 'agent' }));`,
};
async function begin() {
  await stop?.();
  const isNew = !existsSync(path.join(home, 'user-features/mine'));
  if (isNew) writeFeature(path.join(home, 'user-features'), 'mine', MINE);
  const running = await startCore({ release, home });
  ({ stop } = running);
  if (isNew) await accept(running.owner, 'mine');
  return running;
}
const file = (name: string) => path.join(home, 'data', name);
interface Known { logins: Array<{ id: string; feature: string; name: string; kind: string; folder: string | null }>; uses: Record<string, Record<string, { main: string; all: string[]; before: string }>> }
const known = async (owner: Remote) => (await owner.states())['base.logins'] as Known;
const usesOf = async (owner: Remote, profile = 'default', feature = 'mine') => (await known(owner)).uses[profile]![feature]!;
async function say(owner: Remote, text: string, { profile, chat }: { profile?: string; chat?: string } = {}) {
  const id = chat ?? (await owner.call<string>('chats.create', { folder: home, title: text, agent: 'mine.agent' }, profile));
  const before = chatOf(home, id).messages.length;
  await owner.call('chats.send', { chat: id, text });
  await until(`an answer to ${text}`, () => chatOf(home, id).messages.length >= before + 2 && statusOf(chatOf(home, id)) !== 'working');
  return { id, answer: textOf(chatOf(home, id)), error: chatOf(home, id).messages.at(-1)!.error };
}
const where = async (owner: Remote, options: { profile?: string; chat?: string } = {}) => (await say(owner, 'env MEMORY', options)).answer;

test('every profile begins with a login, and two can share one', async () => {
  const { owner } = await begin();
  const work = await owner.call<string>('profiles.add', { name: 'Work' });
  const { logins, uses } = await known(owner);
  expect(logins.filter((l) => l.feature === 'mine').map(({ name, kind }) => [name, kind])).toEqual([['This computer', 'computer'], ['Work', 'own']]);
  expect(Object.keys(uses[work]!).sort()).toEqual(['claude', 'codex', 'mine']);
  expect(await where(owner)).toBe('-');
  expect(await where(owner, { profile: work })).toBe(file(`profiles/${work}/private/mine`));
  // The first one gets that of the other, too.
  const { main } = await usesOf(owner, work);
  await owner.call('base.logins.use', { id: main, profile: 'default', as: 'main' });
  expect(await where(owner)).toBe(file(`profiles/${work}/private/mine`));
  expect((await usesOf(owner)).all).toEqual(['computer-mine', main]);
  // It outlives the profile that it came with, and other things that were kept there do not.
  mkdirSync(file(`profiles/${work}/private/other`), { recursive: true });
  const asked = await owner.call<{ reasons: string[] }>('profiles.remove', { id: work });
  expect(asked.reasons[0]).toContain('Its logins and its vault stay');
  await owner.call('profiles.remove', { id: work, sure: true });
  expect(readdirSync(file(`profiles/${work}/private`))).toContain('mine');
  expect(existsSync(file(`profiles/${work}/private/other`))).toBe(false);
  expect(await where(owner)).toBe(file(`profiles/${work}/private/mine`));
  expect((await known(owner)).uses[work]).toBeUndefined();
}, 20_000);

test('a chat keeps the login it was begun with', async () => {
  const { owner } = await begin();
  const one = await newLogin(owner, 'mine', { name: 'One' });
  // The agent gives them numbers, and the first there is would be one of the other login, too.
  await say(owner, 'first');
  const { id: chat } = await say(owner, 'hello');
  expect((await owner.states())['base.agents'].find((a: any) => a.id === 'mine.agent').options).toHaveLength(3);
  const two = await newLogin(owner, 'mine', { name: 'Two' });
  // Another account may have other models.
  expect((await owner.states())['base.agents'].find((a: any) => a.id === 'mine.agent').options).toEqual([]);
  expect(await where(owner)).toBe(file(`logins/${two}`));
  const again = await begin();
  expect((await say(again.owner, 'remember', { chat })).answer).toBe('hello|remember');
  expect(await where(again.owner, { chat })).toBe(file(`logins/${one}`));
  // Also when the profile does not have it any more. But then it can be removed.
  await again.owner.call('base.logins.use', { id: one, profile: 'default', as: null });
  const last = await begin();
  expect(await where(last.owner, { chat })).toBe(file(`logins/${one}`));
  await last.owner.call('base.logins.remove', { id: one, sure: true });
  expect(existsSync(file(`logins/${one}`))).toBe(false);
  const { owner: after } = await begin();
  expect(await where(after, { chat })).toBe(file(`logins/${two}`));
  expect(chatOf(home, chat).messages.findLast((m) => m.role === 'user')!.anew).toBe(true);
}, 40_000);

test('one chat can have another login than the usual one, if the profile has it', async () => {
  const { owner } = await begin();
  const one = await newLogin(owner, 'mine', { name: 'One' });
  const two = await newLogin(owner, 'mine', { name: 'Two' });
  const create = (loginId: string) => owner.call<string>('chats.create', { folder: home, title: 'x', agent: 'mine.agent', loginId });
  expect(await where(owner, { chat: await create(one) })).toBe(file(`logins/${one}`));
  expect(await where(owner)).toBe(file(`logins/${two}`));
  await owner.call('base.logins.use', { id: one, profile: 'default', as: null });
  for (const id of [one, 'l-nowhere']) await expect(create(id)).rejects.toThrow('does not have this login');
}, 20_000);

test('the only login of a profile stays, and removing says who has it', async () => {
  const { owner, core, url } = await begin();
  const work = await owner.call<string>('profiles.add', { name: 'Work' });
  const { main } = await usesOf(owner, work);
  await expect(owner.call('base.logins.use', { id: main, profile: work, as: null })).rejects.toThrow('only login');
  expect(await owner.call<object>('base.logins.remove', { id: main, sure: true })).toMatchObject({ removed: false, denied: true, reasons: [expect.stringContaining('Work has no other login')] });
  await owner.call('base.logins.use', { id: 'computer-mine', profile: work, as: 'more' });
  expect((await usesOf(owner, work)).main).toBe(main);
  const asked = await owner.call<{ removed: boolean; reasons: string[] }>('base.logins.remove', { id: main });
  expect(asked).toMatchObject({ removed: false, reasons: [expect.stringContaining('“Work” is removed with its settings'), expect.stringContaining('usual login of Work'), 'New chats in Work use “This computer” then.'] });
  expect(await owner.call<object>('base.logins.remove', { id: main, sure: true })).toMatchObject({ removed: true });
  expect((await usesOf(owner, work)).main).toBe('computer-mine');
  await expect(owner.call('base.logins.remove', { id: 'computer-mine', sure: true })).rejects.toThrow('always there');
  // A folder of the user stays as it is, and is one login only.
  const own = path.join(home, 'my-login');
  mkdirSync(own);
  const mine = await newLogin(owner, 'mine', { folder: own });
  await expect(owner.call('base.logins.add', { feature: 'mine', name: 'x', folder: own })).rejects.toThrow('already');
  await expect(owner.call('base.logins.add', { feature: 'mine', name: 'x', folder: '/not/there' })).rejects.toThrow('no folder');
  await expect(owner.call('base.logins.add', { feature: 'antigravity', name: 'x' })).rejects.toThrow('cannot keep');
  await expect(owner.call('base.logins.rename', { id: mine, name: ' ' })).rejects.toThrow('name');
  await owner.call('base.logins.remove', { id: mine, sure: true });
  expect(existsSync(own)).toBe(true);
  // Not while an agent is at work with it.
  const busy = await newLogin(owner, 'mine');
  const chat = await owner.call<string>('chats.create', { folder: home, title: 'x', agent: 'mine.agent' });
  await owner.call('chats.send', { chat, text: 'count 300 20' });
  await until('it works', () => chatOf(home, chat).run?.working);
  expect(await owner.call<object>('base.logins.remove', { id: busy, sure: true })).toMatchObject({ denied: true, reasons: ['An agent works with it. Stop it first.'] });
  await owner.call('chats.stop', { chat });
  // Only the window of the owner hears of them.
  const project = new Remote(url, core.admit({ kind: 'project', folder: home }));
  expect(Object.keys(await project.states())).not.toContain('base.logins');
  await expect(project.call('base.logins.add', { feature: 'mine', name: 'x' })).rejects.toThrow('owner');
}, 20_000);

test('what was set before there were logins becomes one, and its chats go on', async () => {
  // As the version before has left it: two profiles with one folder, one with its own, and the first with that of the computer.
  const chosen = path.join(home, 'chosen');
  for (const at of [chosen, file('profiles/p-b/private/claude'), file('chats')]) mkdirSync(at, { recursive: true });
  const profile = (id: string, name: string) => ({ id, name, color: '#8b5cf6', folder: home, wants: {} });
  const shared = { claude: { login: 'folder', path: chosen } };
  writeFileSync(file('profiles.json'), JSON.stringify({ profiles: [profile('default', 'Personal'), profile('p-a', 'A'), profile('p-b', 'B'), profile('p-c', 'C')], settings: { 'p-a': shared, 'p-c': shared } }));
  writeFileSync(file('chats/c-old.jsonl'), `${JSON.stringify({ n: 1, v: 1, at: 1, events: [{ type: 'created', id: 'c-old', folder: home, title: 'Old', agent: 'claude.agent', profile: 'p-b' }] })}\n`);
  const { owner, core } = await begin();
  const { logins, uses } = await known(owner);
  const nameOf = (id: string) => logins.find((l) => l.id === id)!.name;
  expect(['default', 'p-a', 'p-b', 'p-c'].map((id) => nameOf(uses[id]!.claude!.main))).toEqual(['This computer', 'A', 'B', 'A']);
  expect(logins.filter((l) => l.feature === 'claude')).toHaveLength(3);
  // What was said before knows nothing of logins, and keeps the one that its profile had.
  await newLogin(owner, 'claude', { profile: 'p-b' });
  const folderOf = (chat: string) => (core as any).moves.options.loginOf(core.chats.get(chat));
  expect(folderOf('c-old')).toBe(file('profiles/p-b/private/claude'));
  // The version before still finds what it had.
  expect(JSON.parse(readFileSync(file('profiles.json'), 'utf8')).settings['p-a']).toEqual(shared);
}, 20_000);

test('a damaged file is put aside, and no chat goes on with another login than it had', async () => {
  const { owner } = await begin();
  await newLogin(owner, 'mine');
  const { id: chat } = await say(owner, 'hello');
  await stop!();
  stop = null;
  writeFileSync(file('logins.json'), '{"logins": [');
  const again = await begin();
  expect((await say(again.owner, 'more', { chat })).error).toContain('Nobody knows the login of this chat');
  expect((await say(again.owner, 'hello')).error).toBeUndefined();
  expect(readdirSync(file('.')).some((name) => name.startsWith('logins.json.damaged-'))).toBe(true);
}, 20_000);
