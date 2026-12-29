import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { appendFileSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import type { FoundSession } from '../features/import/types.ts';
import { buildRelease } from '../scripts/release.ts';
import { CHIP, statusOf } from '../src/base/chat.ts';
import type { CoreOptions } from '../src/base/core.ts';
import { accept, AGENT, chatOf, drop, openSettings, Remote, startCore, temp, textOf, until, writeFeature } from './help.ts';

const SHOTS = process.env.SHOTS;
const NAMES = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME'];
const usual = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
let folder: string;
let release: string;
/** Of the made-up user: everything is in here. */
let user: string;
let home: string;
let stop: (() => Promise<unknown>) | null = null;
beforeAll(async () => void (release = await buildRelease(path.join((folder = temp()), 'r'), '1')));
afterAll(() => drop(folder));
beforeEach(() => {
  user = temp();
  home = path.join(user, 'next');
  for (const at of [home, path.join(user, 'shop')]) mkdirSync(at, { recursive: true });
  // Named one by one: Bun does not notice another HOME, and would look at the files of whoever runs this.
  Object.assign(process.env, { CLAUDE_CONFIG_DIR: path.join(user, '.claude'), CODEX_HOME: path.join(user, '.codex') });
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

const T = Date.UTC(2026, 10, 3, 9);
const words = (text: string) => ({ type: 'text', text });
/** An agent that keeps its sessions where the login of Claude Code is. */
async function addAgent(owner: Remote, can = 'resume') {
  const command = { command: AGENT.command, args: [...AGENT.args, '--memory-in', 'CLAUDE_CONFIG_DIR', '--can', can, '--offers', 'config'] };
  writeFeature(path.join(home, 'user-features'), 'mine', { 'core.ts': `import { AgentKind, feature } from '@vibeness/sdk/internal'; export default feature((v) => { v.add(AgentKind, { title: 'Mine', command: () => (${JSON.stringify(command)}) }, { name: 'agent' }); v.action('bring', (chat) => v.chats.bring(chat)); });` });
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

test('a chat of somebody else goes on in a copy, or begins anew where the agent cannot copy', async () => {
  for (const can of ['resume,fork', 'resume']) {
    mkdirSync(path.join(user, '.claude'), { recursive: true });
    const memory = path.join(user, '.claude/memory.json');
    writeFileSync(memory, JSON.stringify({ theirs: ['from the terminal'] }));
    home = path.join(user, can);
    const { owner } = await begin();
    await addAgent(owner, can);
    const chat = await owner.call<string>('mine.bring', { profile: 'default', key: 'k', folder: user, title: 'Copy', at: T, agent: 'mine.agent', session: 'theirs', copy: true, turns: [{ at: T, text: 'hello', parts: [words('hello yourself')] }] });
    expect(chatOf(home, chat)).toMatchObject({ session: null, copyOf: 'theirs' });
    if (can === 'resume') {
      expect(await say(owner, chat, 'remember')).toBe('remember');
      expect(chatOf(home, chat).messages.at(-2)!.anew).toBe(true);
    } else {
      expect(await say(owner, chat, 'remember')).toBe('from the terminal|remember');
      expect(chatOf(home, chat)).toMatchObject({ session: 'theirs-copy', copyOf: null });
    }
    expect(JSON.parse(readFileSync(memory, 'utf8')).theirs).toEqual(['from the terminal']);
  }
}, 30_000);

test('only the owner brings chats, and a feature cannot bring nonsense', async () => {
  const { owner, core, url } = await begin();
  const page = new Remote(url, core.admit({ kind: 'project', folder: user }));
  for (const action of ['sessions', 'open']) await expect(page.call(`import.${action}`, { query: '' })).rejects.toThrow('no action');
  const base = { profile: 'default', key: 'k', folder: '/tmp', title: 'x', at: 1, turns: [{ at: 1, text: 'hello', parts: [] }] };
  writeFeature(path.join(home, 'user-features'), 'mine', {
    'core.ts': `import { feature } from '@vibeness/sdk/internal'; export default feature((v) => { v.action('bring', (chat) => v.chats.bring(chat)); v.action('login', () => v.profiles.loginOf('default', 'mine').settings); });`,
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
  expect(chatOf(home, one).messages[0]!.chips).toMatchObject([{ kind: 'file', name: 'x.exe', type: 'application/octet-stream' }]);
  await owner.call('chats.remove', { chat: one });
  await expect(owner.call('mine.bring', chat)).rejects.toThrow('was removed here');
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
  test('the page: recent chats, a search, and one is opened', async () => {
    programs();
    const { owner } = await begin();
    await owner.call('chats.create', { folder: home, title: 'mine' });
    const { page, problems, shot } = await open(owner);
    await page.getByLabel('Message', { exact: true }).waitFor();
    await openSettings(page, 'Import chats');
    await page.getByRole('list', { name: 'Recent chats' }).getByText('The empty cart').waitFor();
    await shot('page');
    await page.getByLabel('Search chats').fill('nothing like it');
    await page.getByText('Nothing found for “nothing like it”.').waitFor();
    await page.getByLabel('Search chats').fill('tax');
    await page.getByRole('button', { name: /^Add the tax/ }).click();
    await page.getByText('Added.').waitFor();
    // The folder it was in is not on this computer, until somebody makes it.
    await page.getByText('The folder of this chat is gone').waitFor();
    const chat = await owner.call<string>('import.open', { agent: 'codex.agent', id: '21-tax' });
    mkdirSync(chatOf(home, chat).folder, { recursive: true });
    await page.getByLabel('Message', { exact: true }).waitFor();
    expect(problems).toEqual([]);
    await page.close();
  }, 40_000);
});
