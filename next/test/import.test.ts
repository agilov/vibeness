import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { threadsIn } from '../features/import/old.ts';
import type { FoundProfile, FoundSession, Job } from '../features/import/types.ts';
import { adopt, EMPTY_LAYOUT, isGroup, type SidebarItem, type SidebarLayout } from '../features/sidebar/layout.ts';
import { buildRelease } from '../scripts/release.ts';
import { CHIP, statusOf } from '../src/base/chat.ts';
import type { CoreOptions } from '../src/base/core.ts';
import { accept, AGENT, chatFile, chatOf, drop, linesOf, openSettings, Remote, startCore, temp, textOf, until, writeFeature } from './help.ts';

const SHOTS = process.env.SHOTS;
const NAMES = ['VIBENESS_HOME', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME'];
const usual = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
let folder: string;
let release: string;
/** Of the made-up user: everything is in here. */
let user: string;
let old: string;
let home: string;
let stop: (() => Promise<unknown>) | null = null;
beforeAll(async () => void (release = await buildRelease(path.join((folder = temp()), 'r'), '1')));
afterAll(() => drop(folder));
beforeEach(() => {
  user = temp();
  old = path.join(user, '.vibeness');
  home = path.join(user, 'next');
  for (const at of [old, home, path.join(user, 'shop')]) mkdirSync(at, { recursive: true });
  // Named one by one: Bun does not notice another HOME, and would look at the files of whoever runs this.
  Object.assign(process.env, { VIBENESS_HOME: old, CLAUDE_CONFIG_DIR: path.join(user, '.claude'), CODEX_HOME: path.join(user, '.codex') });
});
afterEach(async () => {
  await stop?.();
  stop = null;
  for (const name of NAMES) {
    if (usual[name] === undefined) delete process.env[name];
    else process.env[name] = usual[name];
  }
  drop(user);
});

async function begin(options: Partial<CoreOptions> = {}) {
  await stop?.();
  const running = await startCore({ release, home, ...options });
  ({ stop } = running);
  return running;
}
const write = (name: string, value: unknown) => {
  const at = path.join(old, name);
  mkdirSync(path.dirname(at), { recursive: true });
  writeFileSync(at, typeof value === 'string' ? value : JSON.stringify(value));
};

const T = Date.UTC(2026, 10, 3, 9);
const said = (id: string, role: 'user' | 'assistant', at: number, parts: unknown[], more = {}) => ({ id, role, createdAt: T + at, ...(role === 'assistant' && { finishedAt: T + at + 500 }), parts, status: 'complete', ...more });
const words = (text: string) => ({ type: 'text', text });
const hello = (text = 'hello') => [said('u', 'user', 1_000, [words(text)]), said('a', 'assistant', 2_000, [words(`${text} yourself`)])];
const thread = (id: string, session: object = {}, more: object = {}) => ({
  id, createdAt: T, updatedAt: T + 9_000, customTitle: id, cwd: path.join(user, 'shop'), source: 'vibeness',
  session: { providerId: 'mine', sessionId: `s-${id}`, sessionTitle: null, model: null, mode: 'default', usage: null, messages: hello(), ...session },
  ...more,
});
const threads = (profile: string, all: unknown[]) => write(`threads/${profile}.json`, { version: 1, lastActiveThreadId: null, preferredProviderId: 'claude', threads: all });

const jobOf = async (owner: Remote) => (await owner.states())['import.job'] as Job;
const look = (owner: Remote) => owner.call<FoundProfile[]>('import.look');
async function bring(owner: Remote, profiles?: string[]) {
  await owner.call('import.bring', { profiles: profiles ?? (await look(owner)).map((p) => p.id) });
  await until('the import', async () => (await jobOf(owner)).status === 'done', 20_000);
  return (await jobOf(owner)).result!;
}
/** By title, once the list has them all. */
async function chats(owner: Remote, count: number): Promise<Record<string, any>> {
  let all: any[] = [];
  await until(`${count} chats`, async () => (all = (await owner.states())['base.chats']).length === count).catch((e) => { throw new Error(`${e.message}, there are: ${all.map((c) => c.title)}`); });
  return Object.fromEntries(all.map((c) => [c.title, c]));
}
/** An agent that keeps its sessions where the login of Claude Code is. */
async function addAgent(owner: Remote, can = 'resume') {
  const command = { command: AGENT.command, args: [...AGENT.args, '--memory-in', 'CLAUDE_CONFIG_DIR', '--can', can, '--offers', 'config'] };
  writeFeature(path.join(home, 'user-features'), 'mine', { 'core.ts': `import { AgentKind, feature } from '@vibeness/sdk'; export default feature((v) => v.add(AgentKind, { title: 'Mine', command: () => (${JSON.stringify(command)}) }, { name: 'agent' }));` });
  await accept(owner, 'mine');
}
const say = async (owner: Remote, chat: string, text: string) => {
  const before = chatOf(home, chat).messages.length;
  await owner.call('chats.send', { chat, text });
  await until(`an answer to ${text}`, () => chatOf(home, chat).messages.length >= before + 2 && statusOf(chatOf(home, chat)) !== 'working');
  return textOf(chatOf(home, chat));
};
/** Of every file in a folder: what is in it, and when it was written. */
const stateOf = (at: string): string[] =>
  readdirSync(at, { withFileTypes: true, recursive: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name)).sort()
    .map((file) => `${file} ${statSync(file).mtimeMs} ${createHash('sha256').update(readFileSync(file)).digest('hex')}`);

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('a chat comes with everything that was said, when, and in which session', async () => {
  const context = { id: 'e', tagName: 'BUTTON', selector: '#buy', reactComponent: 'Buy', textPreview: 'Buy', htmlSnippet: '<button>', attributes: {}, rect: {}, pageUrl: 'http://localhost/' };
  const image = (more: object) => ({ type: 'file', attachment: { id: 'f', name: 'shot.png', mimeType: 'image/png', size: 70, kind: 'image', ...more } });
  const messages = [
    said('u1', 'user', 1_000, [words('whatever')], {
      segments: [words(`Look at${CHIP} `), { type: 'element', context }, words(' in '), { type: 'mention', file: { id: 'm', path: 'src', name: 'src', uri: 'file:///x', isDirectory: true } }, image({ data: PNG }), image({ name: 'large.png' })],
    }),
    said('a1', 'assistant', 2_000, [
      { type: 'reasoning', text: 'Hm.' },
      { type: 'tool-call', toolCallId: 't1', toolName: 'Edit', title: 'Edit cart.ts', kind: 'edit', args: { file_path: 'cart.ts' }, argsText: '', result: 'Updated 1 file(s)', diffs: [{ path: 'cart.ts', oldText: 'a', newText: 'b' }] },
      { type: 'tool-call', toolCallId: 't2', toolName: 'run', args: { command: 'make' }, argsText: '', result: [words('no rule')], isError: true },
      { type: 'tool-call', toolCallId: 't3', toolName: 'Subagent', title: 'Read the docs', args: { subagent: 'sub-1', task: 'Read' }, argsText: '', result: 'Short.' },
      words('One.'), words('Two.'),
    ], { plan: [{ content: 'Change it', priority: 'high', status: 'completed' }, { content: 'Check', status: 'odd' }] }),
    said('u2', 'user', 60_000, [words('more')]),
    // Elsewhere, calls may have the names of earlier ones.
    said('a2', 'assistant', 61_000, [{ type: 'tool-call', toolCallId: 't1', toolName: 'cat', args: {}, argsText: '', result: 'x'.repeat(30_000) }], { status: 'error', failure: 'Limit reached' }),
  ];
  const subagents = [{ id: 'sub-1', parent: null, number: 1, title: 'Read the docs', state: 'running', startedAt: T + 2_100 }];
  threads('default', [thread('Cart', { model: 'big', mode: 'free', usage: { used: 5, size: 10 }, messages, subagents })]);
  write('threads/subagents/Cart.json', { 'sub-1': [{ id: 'x', role: 'user', createdAt: T + 2_200, parts: [words('Read them')], status: 'complete' }, { id: 'y', role: 'assistant', createdAt: T + 2_300, parts: [words('They are short.')], status: 'running' }] });
  const { owner, url } = await begin();
  await addAgent(owner);
  expect(await bring(owner)).toMatchObject({ brought: 1, failed: 0, notes: [] });
  const { Cart } = await chats(owner, 1);
  expect(Cart).toMatchObject({ folder: path.join(user, 'shop'), agent: 'mine.agent', profile: 'default', status: 'failed', at: T + 61_500 });
  const chat = chatOf(home, Cart.id);
  expect(chat).toMatchObject({ session: 's-Cart', wants: { model: 'big', mode: 'free' }, usage: { used: 5, size: 10 }, run: null, waiting: [], asks: [] });
  expect(linesOf(home, Cart.id)[0]!.at).toBe(T);
  const [ask, answer, more, failed] = chat.messages;
  expect(ask).toMatchObject({ role: 'user', at: T + 1_000 });
  expect(ask!.parts).toEqual([words(`Look at ${CHIP} in ${CHIP}${CHIP}${CHIP}`)] as any);
  expect(ask!.chips).toMatchObject([{ kind: 'note', name: '<Buy>' }, { kind: 'path', path: 'src', folder: true }, { kind: 'file', name: 'shot.png', type: 'image/png' }, { kind: 'note', name: 'large.png' }]);
  const picture = await fetch(`${url}/file?chat=${Cart.id}&id=${(ask!.chips![2] as any).id}&token=owner`);
  expect(Buffer.from(await picture.arrayBuffer()).toString('base64')).toBe(PNG);
  expect(answer).toMatchObject({ role: 'agent', at: T + 2_000, doneAt: T + 2_500, plan: [{ text: 'Change it', status: 'completed' }, { text: 'Check', status: 'pending' }] });
  expect(answer!.parts).toMatchObject([
    { type: 'thought', text: 'Hm.' },
    { type: 'tool', id: 't1', name: 'Edit', title: 'Edit cart.ts', kind: 'edit', status: 'completed', diffs: [{ path: 'cart.ts', before: 'a', after: 'b' }] },
    { type: 'tool', title: 'run', input: { command: 'make' }, output: 'no rule', status: 'failed' },
    { type: 'tool', name: 'Subagent', subagent: 'sub-1', input: { task: 'Read' }, output: 'Short.', status: 'completed' },
    { type: 'text', text: 'One.\n\nTwo.' },
  ]);
  expect((answer!.parts[1] as any).output).toBeUndefined();
  expect(more).toMatchObject({ role: 'user', at: T + 60_000 });
  expect(failed).toMatchObject({ error: 'Limit reached', doneAt: T + 61_500 });
  expect((failed!.parts[0] as any).output).toHaveLength(20_001);
  expect(chat.subagents).toMatchObject([{ id: 'sub-1', number: 1, state: 'stopped', call: 't3', messages: [{ role: 'user', at: T + 2_200 }, { role: 'agent', at: T + 2_300 }] }]);
});

const PROFILES = {
  activeProfileId: 'default',
  profiles: [
    { id: 'default', name: 'Home', color: '#123456', harnesses: { claude: { mode: 'system' }, codex: { mode: 'system' }, agy: { mode: 'system' } }, defaultProviderId: 'claude', createdAt: 1 },
    { id: 'prof_work', name: 'Work', color: '#abcdef', icon: '💼', harnesses: { claude: { mode: 'isolated' }, codex: { mode: 'isolated' }, agy: { mode: 'isolated' } }, defaultProviderId: 'codex', createdAt: 2 },
    { id: 'prof_far', name: 'Far', color: 'no colour', baseDir: '/not/there', harnesses: { claude: { mode: 'isolated' } }, configFolders: {}, createdAt: 3 },
  ],
};

test('profiles come with their logins, only named, and the next message goes on in the session', async () => {
  const kept = structuredClone(PROFILES) as any;
  kept.profiles[0].baseDir = kept.profiles[1].baseDir = path.join(user, 'shop');
  kept.profiles[2].configFolders = { codex: path.join(user, 'shop') };
  write('profiles.json', kept);
  write('profiles/prof_work/claude/memory.json', { 's-Deal': ['from before'] });
  write('profiles/prof_work/claude/.credentials.json', 'very secret');
  threads('default', [thread('Garden')]);
  threads('prof_work', [thread('Deal'), thread('Old', { sessionId: null })]);
  const { owner } = await begin();
  await addAgent(owner);
  expect(await look(owner)).toMatchObject([{ name: 'Home', chats: 1, fresh: 1, here: false }, { name: 'Work', icon: '💼', chats: 2 }, { name: 'Far', chats: 0 }]);
  expect(await bring(owner)).toMatchObject({ brought: 3, profiles: 3, notes: [] });
  await until('all chats', async () => Object.keys(await chats(owner, 3)).length === 3);
  const states = await owner.states();
  const [first, work, far] = states['base.profiles'];
  expect(first).toMatchObject({ id: 'default', name: 'Home', color: '#123456', folder: path.join(user, 'shop'), agent: 'claude.agent' });
  expect(work).toMatchObject({ name: 'Work', color: '#abcdef', icon: '💼', folder: path.join(user, 'shop'), agent: 'codex.agent' });
  expect(far).toMatchObject({ name: 'Far' });
  expect(states['base.settings'].claude).toMatchObject({ login: 'computer' });
  expect(states[`base.settings@${work.id}`].claude).toEqual({ login: 'folder', path: path.join(old, 'profiles/prof_work/claude') });
  // Nobody has ever signed in there.
  expect(states[`base.settings@${work.id}`].codex.login).toBe('own');
  expect(states[`base.settings@${far.id}`].codex).toEqual({ login: 'folder', path: path.join(user, 'shop') });
  const { Deal, Old, Garden } = await chats(owner, 3);
  expect([Deal.profile, Garden.profile]).toEqual([work.id, 'default']);
  expect(await say(owner, Deal.id, 'remember')).toBe('from before|remember');
  expect(chatOf(home, Deal.id).messages.some((m) => m.anew)).toBe(false);
  // This one had no session any more, so the agent knows nothing, and that is said.
  expect(await say(owner, Old.id, 'remember')).toBe('remember');
  expect(chatOf(home, Old.id).messages.at(-2)!.anew).toBe(true);
  for (const file of readdirSync(home, { recursive: true, withFileTypes: true })) if (file.isFile()) expect(readFileSync(path.join(file.parentPath, file.name), 'utf8')).not.toContain('very secret');
}, 20_000);

test('a first profile that is in use here stays as it is', async () => {
  write('profiles.json', PROFILES);
  threads('default', [thread('Garden')]);
  const { owner } = await begin();
  await owner.call('settings.set', { feature: 'claude', name: 'login', value: 'own' });
  await owner.call('chats.create', { folder: home, title: 'mine' });
  await bring(owner);
  const { Garden, mine } = await chats(owner, 2);
  const states = await owner.states();
  expect(states['base.profiles'][0]).toMatchObject({ id: 'default', name: 'Personal' });
  expect(states['base.settings'].claude.login).toBe('own');
  // With the login of this one, its session would not be found.
  expect(Garden.profile).not.toBe(mine.profile);
  expect(states['base.profiles'].find((p: any) => p.id === Garden.profile)).toMatchObject({ name: 'Home' });
});

test('a second time brings what is new, says what has changed, and nothing there is touched', async () => {
  write('profiles.json', PROFILES);
  threads('default', [thread('One'), thread('Two'), thread('Three')]);
  write('sidebar/default.json', { pinned: [], items: [{ chat: 'local:One' }], hosts: [] });
  write('profiles/prof_work/claude/.credentials.json', 'secret');
  const before = stateOf(old);
  const { owner } = await begin();
  expect((await bring(owner)).brought).toBe(3);
  const came = await chats(owner, 3);
  expect(stateOf(old)).toEqual(before);
  expect((await bring(owner)).brought).toBe(0);
  await owner.call('chats.remove', { chat: came.Three.id });
  threads('default', [thread('One', { messages: [...hello(), said('u2', 'user', 5_000, [words('and more')])] }), thread('Two'), thread('Three'), thread('Four', {}, { createdAt: T + 1 })]);
  // Also by the next core.
  const again = await begin();
  expect((await look(again.owner))[0]).toMatchObject({ chats: 4, fresh: 1, changed: ['One'], removed: 1, here: true });
  expect((await bring(again.owner)).brought).toBe(1);
  const now = await chats(again.owner, 3);
  expect(Object.keys(now).sort()).toEqual(['Four', 'One', 'Two']);
  expect(now.One.id).toBe(came.One.id);
  expect(chatOf(home, came.One.id).messages).toHaveLength(2);
  expect((await again.owner.states())['base.profiles']).toHaveLength(3);
  // A profile that was removed here comes back only when it is asked for, and then as a new one.
  const work = (await again.owner.states())['base.profiles'][1].id;
  threads('prof_work', [thread('Deal')]);
  await bring(again.owner);
  await again.owner.call('profiles.remove', { id: work, sure: true });
  expect((await look(again.owner))[1]).toMatchObject({ here: 'removed', fresh: 1 });
  expect((await bring(again.owner, ['default'])).brought).toBe(0);
  expect((await bring(again.owner, ['prof_work'])).brought).toBe(1);
  expect((await chats(again.owner, 4)).Deal.profile).not.toBe(work);
}, 20_000);

test('damaged and unknown entries are left out and counted, and the others come', async () => {
  const good = (id: string) => JSON.stringify(thread(id));
  const odd = JSON.stringify(thread('Odd', { messages: [null, 5, { role: 'what' }, said('u', 'user', 1, 'no parts' as any), said('a', 'assistant', 2, [{ type: 'from the future' }, null, words('still')], { createdAt: 'yesterday', plan: 7 })], subagents: 'x', usage: { used: 'a', size: 1 } }, { createdAt: null, cwd: 5 }));
  const list = ['5', '{"id":"x"}', '{"id": tru}', good('Fine'), odd, JSON.stringify(thread('Empty', { messages: [] })), good('Fine'), JSON.stringify(thread('Text } ] [ { "threads":[ \\" "'))];
  write('threads/default.json', `{"version":1,"cachedCommands":[{"a":[{}]}],"lastActiveThreadId":"threads","threads":[${list.join(',')},{"id":"cut","session":{"mess`);
  threads('prof_new', [thread('Far')]);
  write('profiles.json', { profiles: [{ id: 'default', name: 'Home' }, { id: '../up', name: 'Up' }, 7, { id: 'prof_new', name: 'New', harnesses: 5 }, { id: 'prof_two', name: 'Two' }] });
  write('threads/prof_two.json', { version: 2, threads: [thread('Newer')] });
  write('sidebar/default.json', '{"pinned": 5, "items": [null, {"group": "g", "items": 3}');
  const { owner } = await begin();
  expect(await look(owner)).toMatchObject([{ chats: 3, damaged: 3 }, { chats: 1, damaged: 0 }, { chats: 0, damaged: 1 }]);
  const result = await bring(owner);
  expect(result).toMatchObject({ brought: 4, failed: 0 });
  expect(result.notes).toEqual([expect.stringContaining('Two cannot be read: It was written by a version')]);
  const all = await chats(owner, 4);
  expect(Object.keys(all).sort()).toEqual(['Far', 'Fine', 'Odd', 'Text } ] [ { "threads":[ \\" "']);
  expect(textOf(chatOf(home, all.Odd.id))).toBe('still');
  expect(all.Odd.folder).toBe(os.homedir());
  // What is no file of ours at all.
  write('threads/default.json', 'nonsense');
  expect((await look(owner))[0]).toMatchObject({ chats: 0, damaged: 1 });
});

test('groups, pins and the order come along, and later ones find their place', async () => {
  const layout = (more: object[] = []) => ({
    pinned: [{ chat: 'local:P', from: 'g' }],
    items: [{ chat: 'local:C' }, { group: 'g', name: 'Shop', folded: true, items: [{ chat: 'local:B' }, ...more, { group: 'h', name: 'Inner', folded: false, items: [{ chat: 'local:D' }] }] }, { chat: 'far:X' }, { chat: 'local:A' }],
    hosts: ['local'],
  });
  threads('default', ['A', 'B', 'C', 'D', 'P', 'Loose'].map((id) => thread(id)));
  write('sidebar/default.json', layout());
  const { owner } = await begin();
  await bring(owner);
  const show = async (count: number) => {
    const names = Object.fromEntries(Object.values(await chats(owner, count)).map((c) => [c.id, c.title]));
    const read = (items: SidebarItem[]): string => items.map((i) => (isGroup(i) ? `[${i.name}${i.folded ? '-' : ''}: ${read(i.items)}]` : names[i.chat])).join(' ');
    const { pinned, items } = (await owner.states())['sidebar.layout'];
    return `${read(pinned)} | ${read(items)}`;
  };
  expect(await show(6)).toBe('P | Loose C [Shop-: B [Inner: D]] A');
  threads('default', ['A', 'B', 'C', 'D', 'P', 'Loose', 'New'].map((id) => thread(id)));
  write('sidebar/default.json', layout([{ chat: 'local:New' }]));
  await bring(owner);
  await until('its place', async () => (await show(7)).includes('B New'));
  expect(await show(7)).toBe('P | Loose C [Shop-: B New [Inner: D]] A');
});

test('a list takes over an order piece by piece, and keeps what the user has done since', () => {
  const chat = (id: string) => ({ chat: id });
  const group = (id: string, ...items: SidebarItem[]) => ({ group: id, name: id, folded: false, items });
  const show = (items: SidebarItem[]): string => items.map((i) => (isGroup(i) ? `[${i.group}: ${show(i.items)}]` : i.chat)).join(' ');
  const whole: SidebarLayout = { pinned: [chat('p'), chat('q')], items: [chat('a'), group('g', chat('b'), chat('c')), chat('d')] };
  const only = (...ids: string[]): SidebarLayout => {
    const pick = (items: SidebarItem[]): SidebarItem[] => items.flatMap((i): SidebarItem[] => (isGroup(i) ? [{ ...i, items: pick(i.items) }] : ids.includes(i.chat) ? [i] : []));
    return { pinned: pick(whole.pinned), items: pick(whole.items) };
  };
  let l = adopt(EMPTY_LAYOUT, only('c'));
  expect(show(l.items)).toBe('[g: c]');
  l = adopt(adopt(l, only('d')), only('q'));
  l = adopt(l, whole);
  expect(`${show(l.pinned)} | ${show(l.items)}`).toBe('p q | a [g: b c] d');
  expect(adopt(l, whole)).toEqual(l);
  // The group is somewhere else now, and one is no longer in it.
  const moved: SidebarLayout = { pinned: [], items: [chat('c'), group('mine', group('g', chat('b')))] };
  expect(show(adopt(moved, whole).items)).toBe('a d c [mine: [g: b]]');
});

test('chats of websites stay limited, and a copy leaves its original alone', async () => {
  write('profiles.json', { profiles: [{ id: 'default', name: 'Home', configFolders: { claude: path.join(user, 'shop') } }] });
  writeFileSync(path.join(user, 'shop/memory.json'), JSON.stringify({ theirs: ['from the terminal'] }));
  threads('default', [
    thread('Copy', { sessionId: null, copyOf: 'theirs' }, { source: 'cli' }),
    thread('Site', { mode: 'free' }, { guest: { grantId: 'x', origin: 'https://example.com', limits: {} } }),
    thread('Waiting', { queue: [{ id: 'q', text: 'later', input: {} }] }),
  ]);
  const { owner } = await begin();
  await addAgent(owner, 'resume,fork');
  expect(await bring(owner)).toMatchObject({ brought: 3, unsent: 1 });
  const { Copy, Site } = await chats(owner, 3);
  expect(Site.from).toEqual({ kind: 'guest', site: 'https://example.com' });
  expect(chatOf(home, Site.id).wants).toEqual({});
  expect(await say(owner, Site.id, 'hello')).toBe('');
  expect(chatOf(home, Site.id).messages.at(-1)!.error).toContain('cannot be told to ask');
  expect(chatOf(home, Copy.id)).toMatchObject({ session: null, copyOf: 'theirs' });
  expect(await say(owner, Copy.id, 'remember')).toBe('from the terminal|remember');
  expect(chatOf(home, Copy.id)).toMatchObject({ session: 'theirs-copy', copyOf: null });
  const kept = JSON.parse(readFileSync(path.join(user, 'shop/memory.json'), 'utf8'));
  expect(kept.theirs).toEqual(['from the terminal']);
}, 20_000);

test('an agent that cannot copy a session begins anew, and that is said', async () => {
  threads('default', [thread('Copy', { sessionId: null, copyOf: 'theirs' })]);
  process.env.CLAUDE_CONFIG_DIR = path.join(user, 'shop');
  writeFileSync(path.join(user, 'shop/memory.json'), JSON.stringify({ theirs: ['from the terminal'] }));
  const { owner } = await begin();
  await addAgent(owner, 'resume');
  await bring(owner);
  const { Copy } = await chats(owner, 1);
  expect(await say(owner, Copy.id, 'remember')).toBe('remember');
  expect(chatOf(home, Copy.id).messages.at(-2)!.anew).toBe(true);
}, 20_000);

test('a long history comes in small steps, and the core goes on in between', async () => {
  const long = Array.from({ length: 700 }, (_, i) => [
    said(`u${i}`, 'user', i * 1_000, [words(`question ${i}`)]),
    said(`a${i}`, 'assistant', i * 1_000 + 1, [...Array.from({ length: 4 }, (_, n) => ({ type: 'tool-call', toolCallId: `t${i}-${n}`, toolName: 'cat', args: {}, argsText: '', result: 'y'.repeat(2_000) })), words('answer')]),
  ]).flat();
  threads('default', [thread('Long', { messages: long }), ...Array.from({ length: 150 }, (_, i) => thread(`Chat ${i}`))]);
  const { owner } = await begin();
  await look(owner);
  let last = performance.now();
  let longest = 0;
  const timer = setInterval(() => {
    longest = Math.max(longest, performance.now() - last);
    last = performance.now();
  }, 1);
  await owner.call('import.bring', { profiles: ['default'] });
  await until('the import', async () => (await Bun.sleep(100), (await jobOf(owner)).status === 'done'), 30_000);
  clearInterval(timer);
  expect(longest).toBeLessThan(400);
  const all = await chats(owner, 151);
  expect(chatOf(home, all.Long.id).messages).toHaveLength(1_400);
  expect(Object.keys((await owner.states())['base.chats'][0])).toContain('session');
}, 40_000);

test('a file is read chat by chat, wherever its pieces end', async () => {
  const file = path.join(user, 'large.json');
  const all = Array.from({ length: 40 }, (_, i) => ({ id: `c${i}`, text: `ä"\\${'€'.repeat(30_000 + i)}`, list: [[{}]] }));
  writeFileSync(file, JSON.stringify({ version: 1, other: { threads: [{ no: 1 }] }, threads: all, after: [{ threads: [{}] }] }));
  const found: unknown[] = [];
  for await (const piece of threadsIn(file)) found.push('json' in piece ? JSON.parse(piece.json) : piece);
  expect(found).toEqual(all);
  expect(await Array.fromAsync(threadsIn(path.join(user, 'none.json')))).toEqual([]);
});

test('interrupted in the middle: what is here is whole, and the rest follows without doubles', async () => {
  threads('default', [thread('One'), thread('Two')]);
  const { owner } = await begin();
  await bring(owner, ['default']);
  const { One, Two } = await chats(owner, 2);
  await stop!();
  stop = null;
  // As a core leaves it that ends before it has written down what it did.
  const at = (name: string) => path.join(home, 'data/features/import', name);
  const job = JSON.parse(readFileSync(at('job.json'), 'utf8'));
  writeFileSync(at('job.json'), JSON.stringify({ ...job, value: { ...job.value, status: 'running' } }));
  const known = JSON.parse(readFileSync(at('known.json'), 'utf8'));
  writeFileSync(at('known.json'), JSON.stringify({ ...known, value: { ...known.value, chats: {} } }));
  writeFileSync(`${chatFile(home, 'b-half')}.part`, '{"n":1');
  const again = await begin();
  expect((await jobOf(again.owner)).status).toBe('stopped');
  expect(existsSync(`${chatFile(home, 'b-half')}.part`)).toBe(false);
  await bring(again.owner);
  const now = await chats(again.owner, 2);
  expect([now.One.id, now.Two.id]).toEqual([One.id, Two.id]);
  expect((await look(again.owner))[0]).toMatchObject({ fresh: 0, changed: [] });
});

test('only the owner brings chats, and a feature cannot bring nonsense', async () => {
  const { owner, core, url } = await begin();
  const page = new Remote(url, core.admit({ kind: 'project', folder: user }));
  for (const action of ['look', 'bring', 'sessions', 'open']) await expect(page.call(`import.${action}`, { profiles: [], query: '' })).rejects.toThrow('no action');
  const base = { profile: 'default', key: 'k', folder: '/tmp', title: 'x', at: 1, turns: [{ at: 1, text: 'hello', parts: [] }] };
  writeFeature(path.join(home, 'user-features'), 'mine', {
    'core.ts': `import { feature } from '@vibeness/sdk'; export default feature((v) => { v.action('bring', (chat) => v.chats.bring(chat)); v.action('secret', () => v.profiles.set('default', 'mine', 'key', 'x')); v.action('login', () => v.profiles.loginOf('default', 'mine').settings); });`,
  }, { settings: [{ id: 'key', name: 'Key', type: 'secret' }] });
  await accept(owner, 'mine');
  const wrong: Array<[object, string]> = [
    [{ profile: 'nowhere' }, 'no profile'], [{ key: '' }, 'no key'], [{ folder: 'shop' }, 'whole path'], [{ title: ' ' }, 'no title'], [{ at: 'now' }, 'times'],
    [{ agent: '../x' }, 'name of an agent'], [{ turns: [{ at: 1, text: 5, parts: [] }] }, 'messages'], [{ subagents: [{ id: 'a', parent: 'b', at: 1 }] }, 'subagents'],
    [{ turns: [{ at: 1, text: 'x', parts: [{ type: 'tool', id: 't', title: 't', status: 'x', subagent: 'nobody' }] }] }, 'not there'],
  ];
  for (const [change, reason] of wrong) await expect(owner.call('mine.bring', { ...base, ...change })).rejects.toThrow(reason);
  expect(readdirSync(path.join(home, 'data/chats')).filter((name) => name.startsWith('b-'))).toEqual([]);
  // Asked for twice at once, and with a file that is none.
  const chat = { ...base, turns: [{ at: 1, text: `${CHIP}hello`, parts: [], chips: [{ kind: 'file', name: 'x.exe', type: 'application/x', data: 'AAAA' }] }] };
  const [one, two] = await Promise.all([owner.call<string>('mine.bring', chat), owner.call<string>('mine.bring', chat)]);
  expect(one).toBe(two);
  expect(chatOf(home, one).messages[0]!.chips).toMatchObject([{ kind: 'note', name: 'x.exe' }]);
  await owner.call('chats.remove', { chat: one });
  await expect(owner.call('mine.bring', chat)).rejects.toThrow('was removed here');
  await expect(owner.call('mine.secret')).rejects.toThrow('Only the owner');
  await owner.call('settings.set', { feature: 'mine', name: 'key', value: 'hidden' });
  expect(await owner.call('mine.login')).toEqual({});
});

const lines = (...all: object[]) => `${all.map((l) => JSON.stringify(l)).join('\n')}\n`;
/** Sessions as Claude Code and Codex keep them. */
function programs() {
  const at = (seconds: number) => new Date(T + seconds * 1_000).toISOString();
  const cwd = path.join(user, 'shop');
  const claude = (id: string, rows: object[], login = path.join(user, '.claude')) => {
    const file = path.join(login, 'projects/-shop', `${id}.jsonl`);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, lines(...rows.map((r) => ({ sessionId: id, cwd, ...r }))));
    utimesSync(file, new Date(T), new Date(T));
    return file;
  };
  const cart = claude('11-cart', [
    { type: 'user', isMeta: true, timestamp: at(0), message: { content: 'for the agent' } },
    { type: 'user', timestamp: at(1), message: { content: '<system-reminder>hidden</system-reminder>Why is the cart empty?' } },
    { type: 'assistant', timestamp: at(2), message: { content: [{ type: 'thinking', thinking: 'Hm' }, { type: 'tool_use', id: 'c1', name: 'Bash', input: { command: 'ls' } }] } },
    { type: 'user', timestamp: at(3), message: { content: [{ type: 'tool_result', tool_use_id: 'c1', content: [{ type: 'text', text: 'cart.ts' }] }] } },
    { type: 'assistant', isSidechain: true, timestamp: at(3), message: { content: [{ type: 'text', text: 'of a subagent' }] } },
    { type: 'assistant', timestamp: at(4), message: { content: [{ type: 'text', text: 'It is new.' }] } },
    { type: 'ai-title', aiTitle: 'The empty cart' },
  ]);
  claude('12-none', [{ type: 'summary', summary: 'x' }]);
  claude('13-work', [{ type: 'user', timestamp: at(1), message: { content: 'At work' } }], path.join(user, 'work-login'));
  const day = path.join(user, '.codex/sessions/2026/11/03');
  mkdirSync(day, { recursive: true });
  writeFileSync(path.join(day, 'rollout-x-21-tax.jsonl'), lines(
    { type: 'session_meta', timestamp: at(0), payload: { id: '21-tax', cwd: path.join(user, 'books') } },
    { type: 'response_item', timestamp: at(0), payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '<environment_context>x</environment_context>' }] } },
    { type: 'response_item', timestamp: at(1), payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Add the tax' }] } },
    { type: 'response_item', timestamp: at(2), payload: { type: 'function_call', call_id: 'x', name: 'shell', arguments: '{"command":["ls"]}' } },
    { type: 'response_item', timestamp: at(3), payload: { type: 'function_call_output', call_id: 'x', output: 'tax.ts' } },
    { type: 'response_item', timestamp: at(4), payload: { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Added.' }] } },
  ) + '{"cut');
  return { cart };
}

test('chats of the programs of agents: found by title and folder, and opened as a copy', async () => {
  const { cart } = programs();
  const { owner } = await begin();
  const find = async (query: string, profile?: string) => (await owner.call<{ found: FoundSession[]; errors: string[] }>('import.sessions', { query }, profile));
  expect((await find('')).found).toEqual([
    { agent: 'codex.agent', id: '21-tax', title: 'Add the tax', folder: path.join(user, 'books'), at: expect.any(Number), chat: null },
    { agent: 'claude.agent', id: '11-cart', title: 'The empty cart', folder: path.join(user, 'shop'), at: T, chat: null },
  ]);
  expect((await find('SHOP empty')).found.map((s) => s.id)).toEqual(['11-cart']);
  expect((await find('books')).found.map((s) => s.id)).toEqual(['21-tax']);
  const before = stateOf(path.join(user, '.claude'));
  const [id, same] = await Promise.all([0, 1].map(() => owner.call<string>('import.open', { agent: 'claude.agent', id: '11-cart' })));
  expect(id).toBe(same!);
  const chat = chatOf(home, id!);
  expect(chat).toMatchObject({ title: 'The empty cart', agent: 'claude.agent', folder: path.join(user, 'shop'), session: null, copyOf: '11-cart' });
  expect(chat.messages).toMatchObject([
    { role: 'user', at: T + 1_000, parts: [words('Why is the cart empty?')] },
    { role: 'agent', at: T + 2_000, doneAt: T + 4_000, parts: [{ type: 'thought' }, { type: 'tool', title: 'Bash', status: 'completed', output: 'cart.ts' }, words('It is new.')] },
  ]);
  const tax = chatOf(home, await owner.call<string>('import.open', { agent: 'codex.agent', id: '21-tax' }));
  expect(tax.messages[1]!.parts).toMatchObject([{ type: 'tool', title: 'shell', input: { command: ['ls'] }, output: 'tax.ts' }, words('Added.')]);
  // What is here already is only of interest to whoever looks for it.
  expect((await find('')).found).toEqual([]);
  expect((await find('cart')).found[0]!.chat).toBe(id!);
  expect(await owner.call<string>('import.open', { agent: 'claude.agent', id: '11-cart' })).toBe(id!);
  await owner.call('chats.remove', { chat: id });
  expect((await find('')).found.map((s) => s.id)).toEqual(['11-cart']);
  expect(await owner.call<string>('import.open', { agent: 'claude.agent', id: '11-cart' })).not.toBe(id!);
  expect(stateOf(path.join(user, '.claude'))).toEqual(before);
  await expect(owner.call('import.open', { agent: 'claude.agent', id: '../../secret' })).rejects.toThrow('gone');
  appendFileSync(cart, lines({ type: 'custom-title', customTitle: 'Renamed' }));
  expect((await find('renamed')).found).toHaveLength(1);
  // Each profile sees the login it has.
  const work = await owner.call<string>('profiles.add', { name: 'Work' });
  await owner.call('settings.set', { feature: 'claude', name: 'path', value: path.join(user, 'work-login') }, work);
  await owner.call('settings.set', { feature: 'claude', name: 'login', value: 'folder' }, work);
  expect((await find('', work)).found.filter((s) => s.agent === 'claude.agent').map((s) => s.title)).toEqual(['At work']);
}, 20_000);

describe('in the window', () => {
  let browser: Browser;
  beforeAll(async () => void (browser = await chromium.launch()));
  afterAll(() => browser.close());

  async function open(owner: Remote) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    page.setDefaultTimeout(5_000);
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    await page.goto(`${owner.url}/#${owner.token}`);
    return { page, problems, shot: async (what: string) => SHOTS && page.screenshot({ path: path.join(SHOTS, `import-${what}.png`) }) };
  }
  const older = () => {
    write('profiles.json', PROFILES);
    threads('default', [thread('Fix the cart'), thread('Plan the garden')]);
    threads('prof_work', [thread('Write the offer', { providerId: 'pi' })]);
    write('sidebar/default.json', { pinned: [], items: [{ group: 'g', name: 'Shop', folded: false, items: [{ chat: 'local:Fix the cart' }] }, { chat: 'local:Plan the garden' }], hosts: ['local'] });
  };
  const click = (page: Page, name: string | RegExp) => page.getByRole('button', { name }).click();

  test('the first start offers what is there, brings it, and is over', async () => {
    older();
    const { owner } = await begin();
    const { page, problems, shot } = await open(owner);
    await page.getByRole('heading', { name: 'Take your chats with you' }).waitFor();
    await page.getByText('2 chats', { exact: true }).waitFor();
    await page.getByText('Pi is not here yet. Add it under More agents, and its chats go on (1).').waitFor();
    await shot('first');
    await click(page, 'Bring everything');
    await page.getByRole('heading', { name: 'Your chats are here' }).waitFor();
    await page.getByText('3 chats brought.').waitFor();
    await page.getByRole('button', { name: 'idle Fix the cart' }).waitFor();
    await page.getByText('Shop', { exact: true }).waitFor();
    await shot('first-done');
    await click(page, 'Go on');
    // Neither this nor the first steps come again.
    await page.getByLabel('Message', { exact: true }).waitFor();
    await page.reload();
    await page.getByLabel('Message', { exact: true }).waitFor();
    await click(page, 'idle Fix the cart');
    await page.getByText('hello yourself').waitFor();
    expect(problems).toEqual([]);
    await page.close();
  }, 30_000);

  test('it can be left for later, and goes on to the first steps', async () => {
    older();
    const { owner } = await begin({ agent: undefined });
    const { page } = await open(owner);
    await click(page, 'Begin without them');
    await page.getByRole('heading', { name: 'Pick an agent to work with' }).waitFor();
    await page.close();
  }, 20_000);

  test('the page: what there is, what is new, what has changed, and the chats of programs', async () => {
    older();
    programs();
    const { owner } = await begin();
    await owner.call('chats.create', { folder: home, title: 'mine' });
    const { page, problems, shot } = await open(owner);
    await page.getByLabel('Message', { exact: true }).waitFor();
    await openSettings(page, 'Import chats');
    const list = page.getByRole('list', { name: 'Profiles' });
    await list.getByText('Work').waitFor();
    await page.getByRole('list', { name: 'Recent chats' }).getByText('The empty cart').waitFor();
    await shot('page');
    await list.getByRole('checkbox').nth(1).click();
    await click(page, 'Bring 2 chats');
    await page.getByText('2 chats brought.').waitFor();
    await list.getByText('2 chats, all here').waitFor();
    threads('default', [thread('Fix the cart', { messages: [...hello(), said('u2', 'user', 5_000, [words('more')])] }), thread('Plan the garden'), thread('Third')]);
    // The page is the same after loading it again.
    await page.reload();
    await list.getByText('3 chats, 1 new').waitFor();
    await list.getByText('One has gone on there since, and stays here as it was: “Fix the cart”.').waitFor();
    await shot('again');
    await click(page, 'Bring 2 chats');
    await page.getByText('2 chats brought.').waitFor();
    await page.getByRole('button', { name: 'Everything is here' }).waitFor();
    // The other half of the page.
    await page.getByLabel('Search chats').fill('nothing like it');
    await page.getByText('Nothing found for “nothing like it”.').waitFor();
    await page.getByLabel('Search chats').fill('tax');
    await click(page, /^Add the tax/);
    await page.getByText('Added.').waitFor();
    await page.getByLabel('Message', { exact: true }).waitFor();
    expect(problems).toEqual([]);
    await page.close();
  }, 40_000);
});
