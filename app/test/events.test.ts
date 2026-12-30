import { afterAll, beforeAll, expect, test } from 'bun:test';
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { EMPTY, replay, statusOf, type Chat, type ChatEvent } from '../src/base/chat.ts';
import { Program } from '../src/program/program.ts';
import { AGENT, chatFile, chatOf, drop, freePort, linesOf, releases, Remote, startCore, temp, textOf, until } from './help.ts';

let folder: string;
let home: string;
let one: string;
let two: string;
let running: Awaited<ReturnType<typeof startCore>>;
beforeAll(async () => {
  folder = temp();
  home = path.join(folder, 'home');
  ({ one, two } = await releases(folder));
  running = await startCore({ release: one, home });
}, 20_000);
afterAll(async () => {
  await running.stop();
  drop(folder);
});
const last = (chat: string) => chatOf(home, chat).messages.at(-1)!;

test('an agent names its chat, until somebody else does', async () => {
  const { owner } = running;
  const titleOf = async (id: string) => ((await owner.states())['base.chats'] as Array<{ id: string; title: string }>).find((c) => c.id === id)!.title;
  const { id } = await running.say('title  Fix the\n cart ');
  expect(await titleOf(id)).toBe('Fix the cart');
  // It may think again. What it was only asked is no name, and neither is what features have added.
  await running.say('title Mend the cart', id);
  await running.say('title title Fix the cart', id);
  await running.say('title <context from="notes">', id);
  await running.say('title', id);
  expect(await titleOf(id)).toBe('Mend the cart');
  await owner.call('chats.rename', { chat: id, title: 'By hand' });
  await running.say('title Something else', id);
  expect(await titleOf(id)).toBe('By hand');
  // One that was called something from the start, such as that of a task.
  const task = await owner.call<string>('chats.create', { folder: home, title: 'A task' });
  await running.say('title Something else', task);
  expect(await titleOf(task)).toBe('A task');
  // An older core reads it as any other new name.
  expect(linesOf(home, id).flatMap((l) => l.events).filter((e) => e.type === 'renamed')).toEqual([{ type: 'renamed', title: 'Fix the cart', by: 'agent' }, { type: 'renamed', title: 'Mend the cart', by: 'agent' }, { type: 'renamed', title: 'By hand' }]);
});

test('a plan, changes of files and a failed command', async () => {
  const { id } = await running.say('plan');
  expect(last(id).plan!.map((e) => e.status)).toEqual(['completed', 'completed', 'in_progress']);
  await running.say('edit src/a.ts', id);
  const { parts, doneAt } = last(id);
  expect(doneAt).toBeGreaterThan(0);
  expect(parts.map((p) => p.type)).toEqual(['thought', 'tool', 'text']);
  expect(parts[1]).toMatchObject({ name: 'Edit', kind: 'edit', status: 'completed', input: { file_path: 'src/a.ts' }, diffs: [{ path: 'src/a.ts', before: 'const a = 1;', after: 'const a = 2;' }] });
  await running.say('run make', id);
  expect(last(id).parts[0]).toMatchObject({ kind: 'execute', status: 'failed', output: 'exit code 1' });
});

test('subagents have chats of their own, ask through the chat, and end with their calls', async () => {
  const { owner } = running;
  const id = await owner.call<string>('chats.create', { folder: home, title: 'x' });
  await owner.call('chats.send', { chat: id, text: 'team' });
  const ask = await until('the question', () => chatOf(home, id).asks[0]);
  let chat = chatOf(home, id);
  expect(ask.of).toBe('sub-2');
  expect(chat.subagents).toMatchObject([
    { number: 1, title: 'Read the docs', state: 'done', parent: null, call: 'to-sub-1' },
    { number: 2, title: 'Try it', state: 'running', call: 'to-sub-2' },
  ]);
  const [docs] = chat.subagents;
  expect(docs!.messages.map((m) => [m.role, m.parts.map((p) => p.type)])).toEqual([['user', ['text']], ['agent', ['tool', 'text']]]);
  expect(docs!.messages[1]!.doneAt).toBeGreaterThan(0);
  expect(chat.messages[1]!.parts).toMatchObject([
    { type: 'tool', subagent: 'sub-1', status: 'completed', output: 'They are short.' },
    { type: 'tool', subagent: 'sub-2', status: 'in_progress' },
  ]);
  // Its memory is not that of the chat.
  expect(chat.usage).toBeNull();
  await owner.call('chats.answer', { chat: id, rpc: ask.rpc, option: 'no' });
  await until('the end', () => statusOf(chatOf(home, id)) === 'idle');
  chat = chatOf(home, id);
  expect(chat.subagents[1]).toMatchObject({ state: 'failed', error: 'Not allowed' });
  expect(chat.messages[1]!.parts[1]).toMatchObject({ status: 'failed' });
});

test('subagents end with their agent; news of a call come late; words without a question do not', () => {
  let n = 0;
  const after = (chat: Chat, ...events: ChatEvent[]) => replay(chat, { n: ++n, at: n, events });
  let chat = after(EMPTY, { type: 'created', id: 'c', folder: '/', title: '' }, { type: 'user', id: 'u', text: 'x', context: [] }, { type: 'start', run: 'r' }, { type: 'session', id: 's' });
  chat = after(chat, { type: 'out', what: 'prompt', user: 'u', line: '' }, { type: 'subagent', id: 'a', parent: null }, { type: 'tool', id: 't', subagent: 'a', status: 'in_progress' }, { type: 'text', text: 'done' }, { type: 'turn-end' });
  chat = after(chat, { type: 'told', of: 'a', id: 'm', text: 'Look here\nand there' });
  expect(chat.subagents[0]!.title).toBe('Look here');
  chat = after(chat, { type: 'text', text: 'too late' }, { type: 'text', of: 'a', text: 'still at it' }, { type: 'tool', id: 't', output: 'found' });
  expect(chat.messages).toHaveLength(2);
  expect(chat.messages[1]!.parts[0]).toMatchObject({ status: 'in_progress', output: 'found' });
  chat = after(chat, { type: 'gone', reason: 'over' });
  expect(chat.subagents[0]).toMatchObject({ state: 'stopped', messages: [{}, { doneAt: n }] });
  expect(chat.messages[1]!.parts[0]).toMatchObject({ status: 'completed' });
});

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('a picture goes to the agent, stays out of the journal, and is there after a change of the core', async () => {
  const at = path.join(folder, 'pictures');
  const program = new Program({ unsigned: true, home: at, release: one, port: await freePort(), agent: AGENT });
  await program.start();
  const owner = new Remote(program.url, program.token);
  const id = await owner.call<string>('chats.create', { folder: at, title: 'x' });
  await owner.call('chats.send', { chat: id, text: 'look', chips: [{ kind: 'file', name: 'dot.png', type: 'image/png', data: PNG }] });
  await program.use(two);
  await until('the answer', () => textOf(chatOf(at, id)) === `image/png, ${Buffer.from(PNG, 'base64').length} bytes`);
  expect(readFileSync(chatFile(at, id), 'utf8')).not.toContain(PNG.slice(0, 40));
  const [file] = chatOf(at, id).messages[0]!.chips! as unknown as [{ id: string }];
  const get = (chat: string, name: string, token = program.token) => fetch(`${program.url}/file?chat=${chat}&id=${name}&token=${token}`);
  const response = await get(id, file!.id);
  expect(response.headers.get('content-type')).toBe('image/png');
  expect(Buffer.from(await response.arrayBuffer()).toString('base64')).toBe(PNG);
  // Nothing else is served, whatever the name.
  for (const name of ['../../secrets.json', `../${id}/${file!.id}`, 'ffff']) expect((await get(id, name)).status).toBe(404);
  expect((await get(id, file!.id, 'guess')).status).toBe(403);
  const send = (type: string, data: string) => owner.call('chats.send', { chat: id, text: 'x', chips: [{ kind: 'file', name: 'x', type, data }] });
  await expect(send('image/png', '')).rejects.toThrow('empty');
  // A refused file refuses the message.
  expect(chatOf(at, id).messages.filter((m) => m.role === 'user')).toHaveLength(1);
  // A page must never get it as what it says it is.
  await send('image/svg+xml', PNG);
  expect(chatOf(at, id).messages.findLast((m) => m.role === 'user')!.chips).toMatchObject([{ type: 'application/octet-stream' }]);
  await program.stop();
}, 20_000);

test('long texts of tools are cut in the journal', async () => {
  const { id } = await running.say(`edit ${'x'.repeat(30_000)}`);
  const call = last(id).parts.find((p) => p.type === 'tool')!;
  expect((call as any).input.file_path).toHaveLength(20_001);
  expect(linesOf(home, id).length).toBeGreaterThan(0);
  expect(existsSync(path.join(home, 'data/chats/files'))).toBe(false);
  expect(readdirSync(path.join(home, 'data/chats')).every((name) => /\.jsonl$|^index\.json$/.test(name))).toBe(true);
});

test('chats at rest are not read until somebody looks, and nothing about them changes', async () => {
  const at = path.join(folder, 'rest');
  let run = await startCore({ release: one, home: at });
  const { id: first } = await run.say('the first');
  const { id: second } = await run.say('the second');
  const { id: third } = await run.say('the third');
  const before = (await run.owner.states())['base.chats'];
  await run.stop();
  // The agents have gone with that core; this one writes it down.
  run = await startCore({ release: one, home: at });
  await run.stop();
  run = await startCore({ release: one, home: at });
  expect(run.core.chats.awake).toBe(0);
  expect((await run.owner.states())['base.chats']).toEqual(before);
  expect((await run.say('more', second)).answer).toBe('more (1)');
  expect(run.core.chats.awake).toBe(1);
  expect((await run.owner.call<unknown[]>('search.find', { query: 'the first' }))).toHaveLength(1);
  await run.owner.call('chats.rename', { chat: first, title: 'Another name' });
  run.core.chats.rest(0);
  // The one with a process stays.
  expect(run.core.chats.awake).toBe(1);
  expect((await run.owner.states())['base.chats'].find((c: any) => c.id === first).title).toBe('Another name');
  await run.owner.call('chats.remove', { chat: third });
  await run.stop();
  // A list from another time, or a damaged one, is not believed.
  appendFileSync(chatFile(at, first), `${JSON.stringify({ n: linesOf(at, first).length + 1, at: 1, events: [{ type: 'renamed', title: 'By hand' }] })}\n`);
  run = await startCore({ release: one, home: at });
  const titles = async () => (await run.owner.states())['base.chats'].map((c: any) => c.title).sort();
  expect(await titles()).toEqual(['By hand', 'the second']);
  await run.stop();
  writeFileSync(path.join(at, 'data/chats/index.json'), '{"v":');
  run = await startCore({ release: one, home: at });
  expect(await titles()).toEqual(['By hand', 'the second']);
  await run.stop();
}, 20_000);
