import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import { statusOf } from '../src/base/chat.ts';
import { chatOf, drop, journalText, linesOf, Remote, startCore, temp, until } from './help.ts';

let folder: string;
let home: string;
let running: Awaited<ReturnType<typeof startCore>>;
beforeAll(async () => {
  folder = temp();
  home = path.join(folder, 'home');
  running = await startCore({ release: await buildRelease(path.join(folder, 'r'), '1'), home });
});
afterAll(async () => {
  await running.stop();
  drop(folder);
});
const admit = (client: Parameters<typeof running.core.admit>[0]) => new Remote(running.url, running.core.admit(client));

test('a client of a project cannot leave its folder', async () => {
  const at = (name: string) => path.join(folder, 'projects', name);
  for (const name of ['a/inner', 'secret']) mkdirSync(at(name), { recursive: true });
  symlinkSync(at('secret'), at('a/link'));
  symlinkSync(at('later'), at('a/dangling'));
  symlinkSync(at('a'), at('same'));
  const project = admit({ kind: 'project', folder: at('a') });
  for (const wrong of [`${at('a')}/../secret`, at('a/link'), `${at('a')}/link/deeper`, at('a/dangling'), at('a/missing'), 'a', '', `${at('a')}/./link`])
    await expect(project.call('chats.create', { folder: wrong, title: wrong })).rejects.toThrow('Not in this folder');
  for (const right of [at('a'), at('a/inner'), `${at('a')}/inner/..`, at('same/inner')]) await project.call('chats.create', { folder: right, title: right });
  // Also for chats that are there already.
  const hidden = await running.owner.call('chats.create', { folder: at('a/link'), title: 'x' });
  await expect(project.call('chats.send', { chat: hidden, text: 'x' })).rejects.toThrow('no such chat');
  expect((await project.states())['base.chats']).toHaveLength(4);
  // The panel may be mounted through a link itself.
  await admit({ kind: 'project', folder: at('same') }).call('chats.create', { folder: at('a/inner'), title: 'x' });
});

test('nobody gets what was sent to the agent; context only where its feature may be used', async () => {
  const { owner } = running;
  await owner.call('tasks.add', { title: 'Private title', brief: 'hello', folder: home });
  await owner.call('tasks.start', { id: 'T1' });
  const { chat } = (await owner.states())['tasks.all'][0];
  await until('the answer', () => chatOf(home, chat).messages.length === 2 && statusOf(chatOf(home, chat)) === 'idle');
  const lines = linesOf(home, chat).length;
  expect(JSON.stringify(linesOf(home, chat))).toContain('/mcp/');
  const [mine, project, guest] = await Promise.all(
    [owner, admit({ kind: 'project', folder: home }), admit({ kind: 'guest', chat })].map((client) => journalText(client, chat, lines)),
  );
  for (const text of [mine!, project!, guest!]) {
    expect(text).not.toContain('/mcp/');
    expect(text).not.toContain('jsonrpc');
    expect(text).toContain('hello');
  }
  expect(mine).toContain('Private title');
  expect(project).not.toContain('You work on the task');
  expect(guest).not.toContain('You work on the task');
});

test('a guest does not answer for the owner', async () => {
  const { owner } = running;
  const chat = await owner.call<string>('chats.create', { folder: home, title: 'x' });
  const guest = admit({ kind: 'guest', chat });
  await guest.call('chats.send', { chat, text: 'ask' });
  const ask = await until('the question', () => chatOf(home, chat).asks[0]);
  await expect(guest.call('chats.answer', { chat, rpc: ask.rpc, option: 'yes' })).rejects.toThrow('owner');
  expect(chatOf(home, chat).asks).toHaveLength(1);
  // Taking back their own request is theirs.
  await guest.call('chats.stop', { chat });
  await until('the end', () => statusOf(chatOf(home, chat)) === 'idle');
});
