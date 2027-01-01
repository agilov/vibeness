import { afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import { AgentProcesses } from '../src/program/agents.ts';
import { AGENT, chatOf, drop, Remote, repository, startCore, statusIn, temp, textOf, until } from './help.ts';

const folder = temp();
let release: string;
let home: string;
let project: string;
let running: Awaited<ReturnType<typeof startCore>>;
const start = async () => void (running = await startCore({ release, home, agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'], careful: { mode: 'ask' } } }));
beforeAll(async () => void (release = await buildRelease(path.join(folder, 'r'), '1')));
beforeEach(async () => {
  home = temp();
  project = repository(path.join(home, 'mono'), { 'web/a.ts': 'one\n', 'backend/keys.txt': 'old\n' });
  await start();
});
afterEach(async () => {
  await running.stop();
  drop(home);
});
process.on('exit', () => drop(folder));

const kept = () => path.join(home, 'files/changes/kept');
const ask = async (client: Remote, chat: string, text: string, meanwhile = () => {}) => {
  const before = chatOf(home, chat).messages.length;
  await client.call('chats.send', { chat, text });
  await until('git to have looked', () => (JSON.parse(readFileSync(path.join(home, 'files/changes/going.json'), 'utf8')) as Record<string, { before: object | null }>)[chat]?.before);
  meanwhile();
  await until('the answer', () => chatOf(home, chat).messages.length >= before + 2 && statusIn(home, chat) === 'idle');
  return chatOf(home, chat).messages.at(-1)!.id;
};
const changed = (chat: string, answer: string) => until('the changes', () => JSON.parse(readFileSync(path.join(kept(), chat, answer, 'changes.json'), 'utf8')) as { files: Array<{ path: string; named: boolean }>; undone: string[] });

test('a page reads and takes back nothing outside of its folder', async () => {
  const web = path.join(project, 'web');
  const page = new Remote(running.url, running.core.admit({ kind: 'project', folder: web }));
  const chat = await page.call<string>('chats.create', { folder: web, title: 'x' });
  const answer = await ask(page, chat, 'write a.ts two', () => writeFileSync(path.join(project, 'backend/keys.txt'), 'DB_PASSWORD=hunter2\n'));
  expect((await changed(chat, answer)).files.map((f) => [f.path, f.named])).toEqual([['a.ts', true]]);
  for (const file of ['../backend/keys.txt', 'backend/keys.txt']) await expect(page.call('changes.diff', { chat, answer, file })).rejects.toThrow('not changed');
  await page.call('changes.toggle', { chat, answer, also: ['../backend/keys.txt'] });
  expect([readFileSync(path.join(web, 'a.ts'), 'utf8'), readFileSync(path.join(project, 'backend/keys.txt'), 'utf8')]).toEqual(['one\n', 'DB_PASSWORD=hunter2\n']);
  expect(await page.call('changes.diff', { chat, answer, file: 'a.ts' })).toBe('@@ -1 +1 @@\n-one\n+two');
});

test('two chats at once: each takes back its own', async () => {
  const [one, two] = await Promise.all(['one', 'two'].map((title) => running.owner.call<string>('chats.create', { folder: project, title }))) as [string, string];
  const [first, second] = await Promise.all([ask(running.owner, one, 'write one.ts x'), ask(running.owner, two, 'write two.ts x')]);
  const of = async (chat: string, answer: string) => (await changed(chat, answer)).files.filter((f) => f.named).map((f) => f.path);
  expect([await of(one, first), await of(two, second)]).toEqual([['one.ts'], ['two.ts']]);
  // What the other one has edited is no news here, and what nobody names is.
  const all = async (chat: string, answer: string) => (await changed(chat, answer)).files.map((f) => f.path);
  expect([await all(one, first), await all(two, second)]).toEqual([['one.ts'], ['two.ts']]);
  const [third] = await Promise.all([ask(running.owner, one, 'count 30 20', () => writeFileSync(path.join(project, 'mine.txt'), 'x')), ask(running.owner, two, 'write four.ts x')]);
  expect(await all(one, third)).toEqual(['mine.txt']);
  rmSync(path.join(project, 'mine.txt'));
  rmSync(path.join(project, 'four.ts'));
  await running.owner.call('changes.toggle', { chat: one, answer: first });
  expect(readdirSync(project).filter((f) => f.endsWith('.ts'))).toEqual(['two.ts']);
});

test('a core that is changed in the middle of an answer loses nothing of it', async () => {
  const agents = new AgentProcesses();
  await running.stop();
  const begin = () => startCore({ release, home, agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'], careful: { mode: 'ask' } }, agents });
  running = await begin();
  const chat = await running.owner.call<string>('chats.create', { folder: project, title: 'x' });
  await running.owner.call('chats.send', { chat, text: 'write web/a.ts two' });
  await until('git to have looked', () => JSON.parse(readFileSync(path.join(home, 'files/changes/going.json'), 'utf8'))[chat]?.before);
  // Its agents go on.
  await running.core.stop();
  running = await begin();
  await until('the answer', () => statusIn(home, chat) === 'idle' && chatOf(home, chat).messages.length === 2);
  const answer = chatOf(home, chat).messages.at(-1)!.id;
  expect((await changed(chat, answer)).files.map((f) => [f.path, f.named])).toEqual([['web/a.ts', true]]);
});

test('what is kept is there for the next core, and goes with its chat', async () => {
  const chat = await running.owner.call<string>('chats.create', { folder: project, title: 'x' });
  const answer = await ask(running.owner, chat, 'write web/a.ts two');
  await changed(chat, answer);
  await running.stop();
  // A chat that was taken away long ago, and what an earlier version has left.
  mkdirSync(path.join(kept(), 'gone', 'a1'), { recursive: true });
  writeFileSync(path.join(home, 'files/changes/old-chat.json'), '{}');
  await start();
  await until('the old to go', () => !readdirSync(kept()).includes('gone') && !readdirSync(path.join(home, 'files/changes')).includes('old-chat.json'));
  await running.owner.call('changes.toggle', { chat, answer });
  expect(readFileSync(path.join(project, 'web/a.ts'), 'utf8')).toBe('one\n');
  expect((await changed(chat, answer)).undone).toEqual(['web/a.ts']);
  expect(textOf(chatOf(home, chat))).toBe('Wrote web/a.ts');
});

test('a chat goes back together with its files, all of them or none', async () => {
  const { owner } = running;
  const at = (file: string) => path.join(project, file);
  const read = (file: string) => readFileSync(at(file), 'utf8');
  const chat = await owner.call<string>('chats.create', { folder: project, title: 'x' });
  const first = await ask(owner, chat, 'write web/a.ts two');
  const second = await ask(owner, chat, 'write web/a.ts three', () => writeFileSync(at('mine.txt'), 'mine\n'));
  const third = await ask(owner, chat, 'write b.ts new');
  for (const answer of [first, second, third]) await changed(chat, answer);
  const message = chatOf(home, chat).messages[2]!.id;
  const back = (others = false) => owner.call('changes.back', { chat, message, others });

  // The last one could go, and the one before cannot.
  const three = read('web/a.ts');
  writeFileSync(at('web/a.ts'), 'of the user\n');
  await expect(back()).rejects.toThrow('web/a.ts: it was changed in the same places since');
  expect([read('web/a.ts'), read('b.ts').length > 0, (await changed(chat, third)).undone]).toEqual(['of the user\n', true, []]);
  writeFileSync(at('web/a.ts'), three);

  await back();
  await owner.call('chats.back', { chat, message });
  expect([read('web/a.ts').trim(), readdirSync(project).includes('b.ts'), read('mine.txt')]).toEqual(['two', false, 'mine\n']);
  await owner.call('chats.forth', { chat });
  await owner.call('changes.forth', { chat });
  expect([read('web/a.ts'), read('b.ts').trim(), (await changed(chat, second)).undone]).toEqual([three, 'new', []]);
  // Nothing waits any more that could come again.
  await owner.call('changes.forth', { chat });

  await back(true);
  expect(readdirSync(project).includes('mine.txt')).toBe(false);
  await owner.call('changes.forth', { chat });
  expect(read('mine.txt')).toBe('mine\n');
});
