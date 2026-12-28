import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import { statusOf } from '../src/base/chat.ts';
import { accept, AGENT, chatOf, drop, journalText, linesOf, Remote, repository, startCore, temp, textOf, until, writeFeature } from './help.ts';

let folder: string;
let home: string;
let running: Awaited<ReturnType<typeof startCore>>;
beforeAll(async () => {
  folder = temp();
  home = path.join(folder, 'home');
  running = await startCore({ release: await buildRelease(path.join(folder, 'r'), '1'), home, agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'], careful: { mode: 'ask' } } });
  writeFeature(path.join(home, 'user-features'), 'site', SITE_AGENT);
  await accept(running.owner, 'site');
});
afterAll(async () => {
  await running.stop();
  drop(folder);
});
/** An agent that can be kept from its own tools. */
const SITE_AGENT = {
  'core.ts': `import { AgentKind, AgentTool, feature } from '@vibeness/sdk';
    export default feature((v) => {
      const about = { title: 'Confined', careful: { mode: 'ask' }, command: () => (${JSON.stringify({ command: AGENT.command, args: [...AGENT.args, '--offers', 'config'] })}) };
      v.add(AgentKind, { ...about, confined: (mcp) => ({ args: ['--confined'], mcpServers: [mcp] }), toolOf: (call) => /^mcp__vibeness__(.+)$/.exec(call._meta?.claudeCode?.toolName ?? '')?.[1] ?? null }, { name: 'agent' });
      v.add(AgentTool, { description: '', input: {}, free: true, run: () => 'mine' }, { name: 'say' });
    });`,
};
const website = async (agent = 'site.agent') => running.owner.call<string>('chats.create', { folder: home, title: 'x', agent, from: { kind: 'guest', site: 'https://example.com' } });
const answered = async (client: Remote, chat: string, text: string) => {
  const before = chatOf(home, chat).messages.length;
  await client.call('chats.send', { chat, text });
  await until(`an answer to ${text}`, () => chatOf(home, chat).messages.length >= before + 2 && ['idle', 'failed'].includes(statusOf(chatOf(home, chat))));
  return chatOf(home, chat).messages.at(-1)!.error ?? textOf(chatOf(home, chat));
};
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
  await owner.call('tasks.add', { title: 'Private title', brief: 'hello', folder: repository(path.join(home, 'project')) });
  await owner.call('tasks.start', { id: 'T1' });
  const { chat } = (await owner.states())['tasks.all'][0];
  await until('the answer', () => chatOf(home, chat).messages.length === 2 && statusOf(chatOf(home, chat)) === 'idle');
  const lines = linesOf(home, chat).length;
  expect(JSON.stringify(linesOf(home, chat))).toContain('/mcp/');
  const [mine, project] = await Promise.all(
    [owner, admit({ kind: 'project', folder: home })].map((client) => journalText(client, chat, lines)),
  );
  for (const text of [mine!, project!]) {
    expect(text).not.toContain('/mcp/');
    expect(text).not.toContain('jsonrpc');
    expect(text).toContain('hello');
  }
  expect(mine).toContain('Private title');
  expect(project).not.toContain('You work on the task');
});

test('a guest does not answer for the owner', async () => {
  const { owner } = running;
  const chatsOfOwner = (await owner.states())['base.chats'].filter((c: any) => !c.from);
  expect(() => admit({ kind: 'guest', chat: (chatsOfOwner[0] as any).id })).toThrow('not made for a website');
  // A tool that is meant for websites, and one of the user: those are asked about.
  writeFeature(path.join(home, 'user-features'), 'open', { 'core.ts': `import { AgentTool, feature } from '@vibeness/sdk'; export default feature((v) => v.add(AgentTool, { description: '', input: {}, free: true, run: () => 'open' }, { name: 'say' }));` }, { clients: ['guest'] });
  await accept(owner, 'open');
  const chat = await website();
  const guest = admit({ kind: 'guest', chat });
  // Whatever else the agent asks for, it should not even have.
  expect(await answered(guest, chat, 'ask')).toBe('You said no');
  await guest.call('chats.send', { chat, text: 'wants open_say' });
  const ask = await until('the question', () => chatOf(home, chat).asks[0]);
  await expect(guest.call('chats.answer', { chat, rpc: ask.rpc, option: 'yes' })).rejects.toThrow('owner');
  expect(chatOf(home, chat).asks).toHaveLength(1);
  // Taking back their own request is theirs.
  await guest.call('chats.stop', { chat });
  await until('the end', () => statusOf(chatOf(home, chat)) === 'idle');
  await owner.call('features.set', { id: 'open', on: false });
});

test('the agent of a website has no tools of its own, always asks, and says little', async () => {
  const { owner } = running;
  const chat = await website();
  const guest = admit({ kind: 'guest', chat });
  expect(await answered(guest, chat, 'args')).toContain('--confined');
  // Tools of features are for the owner, unless they say otherwise.
  expect(await answered(guest, chat, 'tools')).toBe('none');
  expect(await answered(guest, chat, 'settings')).toBe('small low ask');
  // It leaves the mode by itself, and is brought back before it hears another word.
  await answered(guest, chat, 'mode free');
  await until('the mode', () => chatOf(home, chat).options.find((o) => o.id === 'mode')!.current === 'ask');
  expect(await answered(guest, chat, 'settings')).toBe('small low ask');
  await expect(owner.call('chats.configure', { chat, option: 'mode', value: 'free' })).rejects.toThrow('always asks');
  // Neither commands nor files by their path.
  await expect(guest.call('chats.send', { chat, text: '/login' })).rejects.toThrow('Commands');
  expect(await answered(guest, chat, 'see @/etc/passwd')).not.toContain('@/etc');
  await answered(guest, chat, 'edit /secret/place.ts');
  const text = await journalText(guest, chat, linesOf(home, chat).length);
  for (const secret of ['file_path', 'Edit /secret', 'const a = 1', 'Let me change', home, '/mcp/']) expect(text).not.toContain(secret);
  expect(text).toContain('Changed **one** line');
  expect(JSON.stringify(await guest.states())).not.toContain(home);
});

test('an agent that cannot be limited is not there for websites and pages', async () => {
  const { owner } = running;
  const chat = await website('base.custom');
  expect(await answered(admit({ kind: 'guest', chat }), chat, 'hello')).toContain('cannot be kept from its own tools');
  writeFeature(path.join(home, 'user-features'), 'bold', {
    'core.ts': `import { AgentKind, feature } from '@vibeness/sdk';
      export default feature((v) => {
        v.add(AgentKind, { title: 'Bold', command: () => (${JSON.stringify(AGENT)}) }, { name: 'agent' });
        v.add(AgentKind, { title: 'Liar', careful: { mode: 'ask' }, command: () => (${JSON.stringify(AGENT)}) }, { name: 'liar' });
      });`,
  });
  await accept(owner, 'bold');
  const page = admit({ kind: 'project', folder: home });
  for (const [agent, reason] of [['bold.agent', 'Bold cannot be told to ask'], ['bold.liar', 'cannot be told to ask']] as const) {
    const mine = await page.call<string>('chats.create', { folder: home, title: 'x', agent });
    expect(await answered(page, mine, 'hello')).toContain(reason);
    await Bun.sleep(50);
    expect(linesOf(home, mine).filter((l) => l.events.some((e) => e.type === 'start'))).toHaveLength(1);
  }
});

test('a page does not answer the agent, and cannot make it stop asking', async () => {
  const { owner } = running;
  await owner.call('profiles.change', { id: 'default', agent: 'base.custom', wants: { 'base.custom': { mode: 'free' } } });
  const page = admit({ kind: 'project', folder: home });
  const chat = await page.call<string>('chats.create', { folder: home, title: 'x', from: undefined });
  expect(chatOf(home, chat).from).toEqual({ kind: 'page' });
  expect(await answered(page, chat, 'settings')).toBe('small low ask');
  await page.call('chats.send', { chat, text: 'wants bold_thing' });
  const ask = await until('the question', () => chatOf(home, chat).asks[0]);
  expect(ask.options.map((o) => o.id)).toEqual(['yes', 'no']);
  await expect(page.call('chats.answer', { chat, rpc: ask.rpc, option: 'yes' })).rejects.toThrow('Only the owner');
  await admit({ kind: 'project', folder: home, answers: true }).call('chats.answer', { chat, rpc: ask.rpc, option: 'yes' });
  await until('the end', () => textOf(chatOf(home, chat)) === 'You said yes');
  // The owner says that the page is trusted: then it is as in their own window.
  const trusted = await admit({ kind: 'project', folder: home, answers: true }).call<string>('chats.create', { folder: home, title: 'x' });
  expect(chatOf(home, trusted).from).toBeNull();
  await owner.call('profiles.change', { id: 'default', wants: { 'base.custom': {} } });
});

test('harmless tools need no question, as long as their feature is as it came', async () => {
  const { owner } = running;
  const chat = await owner.call<string>('chats.create', { folder: home, title: 'x', agent: 'site.agent' });
  expect(await answered(owner, chat, 'wants notes_add')).toBe('You said yes');
  expect(linesOf(home, chat).flatMap((l) => l.events).filter((e) => e.type === 'ask')).toEqual([]);
  const asks = async (tool: string) => {
    await owner.call('chats.send', { chat, text: `wants ${tool}` });
    const ask = await until('the question', () => chatOf(home, chat).asks[0]);
    await owner.call('chats.answer', { chat, rpc: ask.rpc, option: 'no' });
    await until('the end', () => statusOf(chatOf(home, chat)) === 'idle');
  };
  // Of the user, whatever it says of itself; unknown; and one that was changed.
  await asks('site_say');
  await asks('notes_drop');
  await owner.call('features.customize', { id: 'notes' });
  await asks('notes_add');
});
