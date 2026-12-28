import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import { statusOf } from '../src/base/chat.ts';
import { Program } from '../src/program/program.ts';
import { accept, AGENT, chatOf, drop, freePort, Remote, repository, startCore, temp, textOf, until, writeFeature } from './help.ts';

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
  const running = await startCore({ release, home, agent: { ...AGENT, args: [...AGENT.args, ...options], careful: { mode: 'ask' } } });
  ({ stop } = running);
  return running;
}
const file = (name: string) => path.join(home, 'data', name);

/** Says something in a chat, in a new one of the profile if there is none. */
async function say(owner: Remote, text: string, { profile, chat }: { profile?: string; chat?: string }) {
  const id = chat ?? (await owner.call<string>('chats.create', { folder: home, title: text }, profile));
  const before = chatOf(home, id).messages.length;
  await owner.call('chats.send', { chat: id, text });
  await until(`an answer to ${text}`, () => chatOf(home, id).messages.length >= before + 2 && statusOf(chatOf(home, id)) !== 'working');
  return { id, answer: textOf(chatOf(home, id)), error: chatOf(home, id).messages.at(-1)!.error };
}

test('agents of two profiles run side by side, each with its login', async () => {
  const before = { ...process.env };
  Object.assign(process.env, { ANTHROPIC_API_KEY: 'of the computer', OPENAI_API_KEY: 'of the computer too' });
  delete process.env.CLAUDE_CONFIG_DIR;
  // Through the real program: what is taken away must also arrive there.
  const program = new Program({ release, home, port: await freePort(), agent: AGENT });
  stop = async () => {
    await program.stop();
    for (const name of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'CLAUDE_CONFIG_DIR']) {
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
    }
  };
  await program.start();
  const owner = new Remote(program.url, program.token);
  const work = await owner.call<string>('profiles.add', { name: 'Work' });
  await owner.call('settings.set', { feature: 'claude', name: 'login', value: 'own' }, work);
  const asked = 'env CLAUDE_CONFIG_DIR ANTHROPIC_API_KEY OPENAI_API_KEY';
  const [mine, works] = await Promise.all([say(owner, asked, {}), say(owner, asked, { profile: work })]);
  expect(mine.answer).toBe('- of the computer of the computer too');
  // The agent is another one than Claude, but it might start it.
  const own = file(`profiles/${work}/private/claude`);
  expect(works.answer).toBe(`${own} - -`);
  expect(statSync(own).mode & 0o777).toBe(0o700);
  // A folder the user has chosen. The usual one is the same as no variable at all.
  await owner.call('settings.set', { feature: 'claude', name: 'login', value: 'folder' }, work);
  expect((await say(owner, asked, { profile: work })).error).toContain('Claude Code: The folder of the login is not chosen yet');
  await owner.call('settings.set', { feature: 'claude', name: 'path', value: home }, work);
  expect((await say(owner, asked, { profile: work })).answer).toBe(`${home} - -`);
  const usual = path.join(process.env.HOME!, '.claude');
  if (!existsSync(usual)) return;
  await owner.call('settings.set', { feature: 'claude', name: 'path', value: '~/.claude' }, work);
  expect((await say(owner, asked, { profile: work })).answer).toBe('- - -');
}, 20_000);

const MINE = {
  settings: [
    { id: 'login', name: 'Login', type: 'choice', per: 'profile', choices: [{ id: 'one', name: 'One' }, { id: 'two', name: 'Two' }] },
    { id: 'key', name: 'Key', type: 'secret', per: 'profile' },
    { id: 'loud', name: 'Loud', type: 'switch' },
  ],
};
const mine = {
  'core.ts': `import { AgentTool, feature } from '@vibeness/sdk';
    export default feature((v) => {
      v.add(AgentTool, { description: '', input: {}, run: (_, chat) => JSON.stringify([v.settings(chat.profile).get(), v.settings().get()]) }, { name: 'settings' });
    });`,
};

test('settings: declared by the feature, kept by profile, secrets only in the core', async () => {
  const { owner, core, url } = await begin();
  writeFeature(path.join(home, 'user-features'), 'mine', mine, MINE);
  await accept(owner, 'mine');
  const work = await owner.call<string>('profiles.add', { name: 'Work' });
  const set = (name: string, value: unknown, profile?: string) => owner.call('settings.set', { feature: 'mine', name, value }, profile);
  await set('login', 'two', work);
  await set('key', 'very secret', work);
  await set('loud', true, work);
  const usual = [{ login: 'one', key: '', loud: true }, { loud: true }];
  expect(JSON.parse((await say(owner, 'tool mine_settings', {})).answer)).toEqual(usual);
  expect(JSON.parse((await say(owner, 'tool mine_settings', { profile: work })).answer)).toEqual([{ login: 'two', key: 'very secret', loud: true }, { loud: true }]);

  const states = await owner.states();
  expect(states['base.settings'].mine).toEqual({ login: 'one', key: false, loud: true });
  expect(states[`base.settings@${work}`].mine).toEqual({ login: 'two', key: true, loud: true });
  expect(JSON.stringify(states)).not.toContain('very secret');
  expect(readFileSync(file('profiles.json'), 'utf8')).not.toContain('very secret');
  expect(statSync(file('secrets.json')).mode & 0o777).toBe(0o600);

  for (const [name, value] of [['login', 'three'], ['loud', 'yes'], ['key', 5]] as const) await expect(set(name, value)).rejects.toThrow('cannot be set');
  await expect(set('unknown', 'x')).rejects.toThrow('no setting');
  await expect(set('login', 'two', 'nowhere')).rejects.toThrow('no profile');
  await expect(owner.call('settings.set', { feature: 'claude', name: 'path', value: '/not/there' })).rejects.toThrow('no folder');
  const project = new Remote(url, core.admit({ kind: 'project', folder: home }));
  await expect(project.call('settings.set', { feature: 'mine', name: 'loud', value: false })).rejects.toThrow('owner');

  // A new one takes over nothing, and its agents have logins of their own.
  const next = await owner.call<string>('profiles.add', { name: 'Next' });
  const now = await owner.states();
  expect(now[`base.settings@${next}`]).toMatchObject({ mine: { login: 'one', key: false }, claude: { login: 'own' }, codex: { login: 'own' } });
  expect(now['base.settings'].claude.login).toBe('computer');
  await expect(project.call('folders.pick', {})).rejects.toThrow();

  // They outlive the core, and the feature being off.
  const again = await begin();
  await again.owner.call('features.set', { id: 'mine', on: false });
  await again.owner.call('features.set', { id: 'mine', on: true });
  expect((await again.owner.states())[`base.settings@${work}`].mine).toEqual({ login: 'two', key: true, loud: true });
  await again.owner.call('settings.set', { feature: 'mine', name: 'key', value: null }, work);
  expect((await again.owner.states())[`base.settings@${work}`].mine.key).toBe(false);
});

test('new settings need the approval of the user like new code', async () => {
  const { owner, info } = await begin();
  const at = writeFeature(path.join(home, 'user-features'), 'mine', mine, MINE);
  await accept(owner, 'mine');
  writeFileSync(path.join(at, 'feature.json'), JSON.stringify({ id: 'mine', name: 'mine', description: '', api: 1, settings: [{ id: 'more', name: 'More', type: 'text' }] }));
  await until('the change', async () => (await info('mine'))?.needs === 'changed');
  expect((await info('mine'))!.settings.map((s) => s.id)).toEqual(['login', 'key', 'loud']);
  writeFileSync(path.join(at, 'feature.json'), JSON.stringify({ id: 'mine', name: 'mine', description: '', api: 1, settings: [{ id: 'x', name: 'X', type: 'magic' }] }));
  await until('the mistake', async () => (await info('mine'))?.error?.includes('unknown type magic'));
});

test('chats, tasks and what is found stay in their profile', async () => {
  const { owner, core, url } = await begin();
  const work = await owner.call<string>('profiles.add', { name: 'Work' });
  const project = repository(path.join(home, 'project'));
  await owner.call('tasks.add', { title: 'Shed at home', brief: 'hello', folder: project });
  await owner.call('tasks.add', { title: 'Shed at work', brief: 'hello', folder: project }, work);
  // An agent proposes to its own profile, and a task is worked on there.
  const proposing = await owner.call<string>('chats.create', { folder: project, title: 'x' }, work);
  await say(owner, 'tool tasks_propose {"title":"Shed, proposed","brief":"hello"}', { chat: proposing });
  await owner.call('tasks.start', { id: 'T1' }, work);
  const states = await owner.states();
  expect(states['tasks.all'].map((t: any) => t.title)).toEqual(['Shed at home']);
  expect(states[`tasks.all@${work}`].map((t: any) => t.title)).toEqual(['Shed at work', 'Shed, proposed']);
  const { chat } = states[`tasks.all@${work}`][0];
  expect(chatOf(home, chat).profile).toBe(work);
  const found = async (profile?: string) => (await owner.call<Array<{ title: string }>>('search.find', { query: 'shed' }, profile)).map((f) => f.title);
  expect(await found()).toEqual(['Shed at home']);
  expect(await found(work)).not.toContain('Shed at home');
  await until('the task to rest', () => statusOf(chatOf(home, chat)) === 'idle');

  // A page sees the profile it was let into, whatever it asks for.
  const at = (profile?: string) => new Remote(url, core.admit({ kind: 'project', folder: home, profile }));
  const id = await at(work).call<string>('chats.create', { folder: home, title: 'of the page' }, 'default');
  expect(chatOf(home, id).profile).toBe(work);
  const [first, second] = [await at().states(), await at(work).states()];
  expect(first['base.chats']).toEqual([]);
  expect(second['base.chats']).toHaveLength(3);
  expect(second['base.profiles']).toEqual([{ id: work, name: 'Work', color: expect.any(String) }]);
  expect(Object.keys(second).filter((name) => name === 'base.agents' || name === 'base.settings')).toEqual([]);
  await expect(at().call('chats.send', { chat: id, text: 'x' })).rejects.toThrow('no such chat');
  // What a feature does without a window has to say where.
  expect(() => (core as any).create({ folder: home, title: 'x' }, { kind: 'owner' })).toThrow('which profile');
});

test('a profile says what new chats begin with; the mode only for the owner', async () => {
  const { owner, core, url } = await begin('--offers', 'config');
  const work = await owner.call<string>('profiles.add', { name: 'Work' });
  await say(owner, 'hello', { profile: work });
  // Another account may have other models, so what was offered here is not said there.
  const offered = await owner.states();
  expect(offered['base.agents'][0].options).toEqual([]);
  expect(offered[`base.agents@${work}`][0].options).toHaveLength(3);
  await owner.call('profiles.change', { id: work, agent: 'base.custom', wants: { 'base.custom': { model: 'big', mode: 'free' } } });
  expect((await say(owner, 'settings', { profile: work })).answer).toBe('big low free');
  expect((await say(owner, 'settings', {})).answer).toBe('small low ask');
  const project = new Remote(url, core.admit({ kind: 'project', folder: home, profile: work }));
  expect((await say(project, 'settings', {})).answer).toBe('big low ask');
  // The agent of a profile may be gone.
  await owner.call('profiles.change', { id: work, agent: 'gone.agent' });
  expect((await say(owner, 'settings', { profile: work })).answer).toBe('big low free');
});

test('another login begins with the next process, and the agent then says that it knows nothing', async () => {
  const { owner } = await begin();
  const agent = `{ title: 'Mine', command: () => (${JSON.stringify({ command: AGENT.command, args: [...AGENT.args, '--memory-in', 'MINE_HOME', '--can', 'resume'] })}),
    env: (profile) => ({ MINE_HOME: profile.settings.login === 'two' ? profile.folder : ${JSON.stringify(home)} }) }`;
  writeFeature(path.join(home, 'user-features'), 'mine', { 'core.ts': `import { AgentKind, feature } from '@vibeness/sdk'; export default feature((v) => v.add(AgentKind, ${agent}, { name: 'agent' }));` }, MINE);
  await accept(owner, 'mine');
  const chat = await owner.call<string>('chats.create', { folder: home, title: 'x', agent: 'mine.agent' });
  await say(owner, 'hello', { chat });
  await owner.call('settings.set', { feature: 'mine', name: 'login', value: 'two' });
  // The process that runs keeps the login it has.
  expect((await say(owner, 'remember', { chat })).answer).toBe('hello|remember');
  const again = await begin();
  expect((await say(again.owner, 'remember', { chat })).answer).toBe('remember');
  expect(chatOf(home, chat).messages.at(-2)!.anew).toBe(true);
});

test('nothing starts with a login that is in doubt', async () => {
  const { owner } = await begin();
  const work = await owner.call<string>('profiles.add', { name: 'Work' });
  const { id } = await say(owner, 'hello', { profile: work });
  writeFeature(path.join(home, 'user-features'), 'mine', {
    'core.ts': "import { AgentKind, feature } from '@vibeness/sdk'; export default feature((v) => v.add(AgentKind, { title: 'Mine', command: () => ({ missing: 'x' }), env: () => { throw new Error('no idea'); } }, { name: 'agent' }));",
  });
  await accept(owner, 'mine');
  expect((await say(owner, 'hello', {})).error).toBe('Mine: no idea');
  await owner.call('features.set', { id: 'mine', on: false });
  expect((await say(owner, 'hello', {})).error).toBeUndefined();
  // With a damaged file the profile is unknown, and its chats do not go on as somebody else.
  await stop!();
  stop = null;
  writeFileSync(file('profiles.json'), '{"profiles": [');
  const again = await begin();
  expect((await say(again.owner, 'more', { chat: id })).error).toBe(`There is no profile ${work}`);
  expect((await say(again.owner, 'hello', {})).error).toBeUndefined();
  expect(readdirSync(file('.')).some((name) => name.startsWith('profiles.json.damaged-'))).toBe(true);
  // A new profile does not take over its chats.
  const next = await again.owner.call<string>('profiles.add', { name: 'Work' });
  expect((await again.owner.states())['base.chats'].filter((c: any) => c.profile === next)).toEqual([]);
}, 20_000);
