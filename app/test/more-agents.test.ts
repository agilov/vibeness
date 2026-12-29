import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { statusOf } from '../src/base/chat.ts';
import { words } from '../features/agents/types.ts';
import { AGENT, chatOf, drop, openSettings, releases, Remote, startCore, temp, textOf, until } from './help.ts';

let folder: string;
let release: string;
beforeAll(async () => {
  folder = temp();
  ({ one: release } = await releases(folder));
}, 30_000);
afterAll(() => drop(folder));

test('a command is read as a shell reads it', () => {
  expect(words(`  "/a b/agent" --acp 'x "y"' z=""  `)).toEqual(['/a b/agent', '--acp', 'x "y"', 'z=']);
  expect(words("a ''")).toEqual(['a', '']);
  expect(() => words('a "b')).toThrow('not closed');
});

test('an agent of the user: added, used, kept, removed', async () => {
  const home = path.join(folder, 'home');
  let running = await startCore({ release, home });
  const project = new Remote(running.url, running.core.admit({ kind: 'project', folder }));
  await expect(project.call('agents.write', { name: 'x', line: 'x' })).rejects.toThrow();
  await expect(running.owner.call('agents.add', { id: 'nobody' })).rejects.toThrow('Nobody knows');

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.setDefaultTimeout(5_000);
  await page.goto(`${running.url}/#owner`);
  await openSettings(page, 'More agents');
  await page.getByRole('button', { name: 'Add your own' }).click();
  await page.getByLabel('Name').fill('Mine');
  await page.getByLabel('Command').fill(`node "${AGENT.args[0]}" 'open`);
  await page.getByRole('button', { name: 'Add', exact: true }).first().click();
  await page.getByRole('alert').getByText('not closed').waitFor();
  await page.getByLabel('Command').fill(`node "${AGENT.args[0]}" --x 'two words'`);
  await page.getByRole('button', { name: 'Add', exact: true }).first().click();
  const mine = page.getByRole('listitem', { name: 'Mine' });
  await mine.waitFor();
  // One that Vibeness knows, and that is not on this computer.
  const goose = page.getByRole('listitem', { name: 'Goose' });
  await goose.getByRole('button', { name: 'Add' }).click();
  await goose.getByText('Goose is not installed').or(goose.getByRole('button', { name: 'Sign in' })).waitFor();

  const agent = async () => (await running.owner.states())['base.agents'].find((a: any) => a.title === 'Mine');
  const { id } = await agent();
  const said = async (chat?: string) => {
    const made = chat ?? (await running.owner.call<string>('chats.create', { folder, title: 'x', agent: id }));
    await running.say('args', made);
    return made;
  };
  const chat = await said();
  expect(textOf(chatOf(home, chat))).toBe('two words');
  // Nobody knows how it asks, so a page gets no answer from it.
  const ofPage = await project.call<string>('chats.create', { folder, title: 'x', agent: id });
  await project.call('chats.send', { chat: ofPage, text: 'args' }).catch(() => {});
  await until('the refusal', () => statusOf(chatOf(home, ofPage)) === 'failed');
  expect(JSON.stringify(chatOf(home, ofPage).messages)).toContain('cannot be told to ask');
  // The same one after a new start.
  await running.stop();
  running = await startCore({ release, home });
  expect((await agent()).id).toBe(id);
  await said(chat);
  await running.owner.call('agents.remove', { id: id.split('.')[1] });
  expect(await agent()).toBeUndefined();
  await browser.close();
  await running.stop();
}, 40_000);

test('Codex asks by the id of a call alone: the window says about what, and harmless tools need no question', async () => {
  const bin = path.join(folder, 'bin');
  mkdirSync(bin);
  writeFileSync(path.join(bin, 'codex-acp'), `#!/bin/sh\nexec node "${AGENT.args[0]}" "$@"\n`);
  chmodSync(path.join(bin, 'codex-acp'), 0o755);
  const usual = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${usual}`;
  const home = path.join(folder, 'codex');
  const running = await startCore({ release, home });
  const ask = async (text: string) => {
    const chat = await running.owner.call<string>('chats.create', { folder, title: 'x', agent: 'codex.agent' });
    await running.owner.call('chats.send', { chat, text });
    await until('a question or the end', () => ['asks', 'idle'].includes(statusOf(chatOf(home, chat))) && chatOf(home, chat).messages.length > 1);
    return chatOf(home, chat);
  };
  const free = await ask('codex vibeness notes_add');
  await until('the end', () => textOf(chatOf(home, free.id)) === 'You said yes');
  expect(free.asks).toEqual([]);
  // Another server, a tool that is not free, and one that only looks like it.
  for (const [text, title] of [['codex other notes_add', 'other: notes_add'], ['codex vibeness nothing', 'vibeness: nothing'], ['codex vibeness notes_add lies', 'vibeness: notes_add']] as const) {
    const [question] = (await ask(text)).asks;
    expect(question).toMatchObject({ title, kind: 'execute', input: { tool: text.split(' ')[2] } });
  }
  process.env.PATH = usual;
  await running.stop();
}, 30_000);

test('Claude Code and Codex are those of the user, and not those that their adapters bring along', async () => {
  const bin = path.join(folder, 'own-bin');
  mkdirSync(bin);
  const make = (name: string, does: string) => writeFileSync(path.join(bin, name), `#!/bin/sh\n${does}\n`, { mode: 0o755 });
  for (const name of ['claude', 'codex']) make(name, 'exit 1');
  for (const name of ['claude-agent-acp', 'codex-acp']) make(name, `exec node "${AGENT.args[0]}" "$@"`);
  // Whoever runs this may be in Claude Code, which sets it.
  delete process.env.CLAUDE_CODE_EXECUTABLE;
  delete process.env.CODEX_PATH;
  const usual = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${usual}`;
  const home = path.join(folder, 'own');
  const running = await startCore({ release, home });
  for (const [name, variable] of [['claude', 'CLAUDE_CODE_EXECUTABLE'], ['codex', 'CODEX_PATH']] as const) {
    const chat = await running.owner.call<string>('chats.create', { folder, title: 'x', agent: `${name}.agent` });
    await running.owner.call('chats.send', { chat, text: `env ${variable}` });
    await until('the answer', () => statusOf(chatOf(home, chat)) === 'idle' && chatOf(home, chat).messages.length > 1);
    expect(textOf(chatOf(home, chat))).toBe(path.join(bin, name));
  }
  process.env.PATH = usual;
  await running.stop();
}, 30_000);
