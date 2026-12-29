import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webkit, type Browser } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { AGENT, chatOf, drop, linesOf, startCore, temp, textOf, until } from './help.ts';

let folder: string;
let browser: Browser;
let running: Awaited<ReturnType<typeof startCore>>;
const home = () => path.join(folder, 'home');
beforeAll(async () => {
  folder = temp();
  const release = await buildRelease(path.join(folder, 'r'), '1');
  browser = await webkit.launch();
  running = await startCore({ release, home: home(), agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'] } });
}, 40_000);
afterAll(async () => {
  await browser.close();
  await running.stop();
  drop(folder);
});
const open = async (chat: string) => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.setDefaultTimeout(5_000);
  await page.addInitScript((id) => sessionStorage.setItem('vibeness:chat', id), chat);
  await page.goto(`${running.url}/#owner`);
  return page;
};

test('after an answer that has failed, it can be tried again', async () => {
  const id = await running.owner.call<string>('chats.create', { folder: home(), title: 'Fails' });
  await running.owner.call('chats.send', { chat: id, text: 'crash' });
  await until('the end', () => chatOf(home(), id).messages.at(-1)?.error);
  const page = await open(id);
  await page.getByRole('group', { name: 'After the error' }).getByRole('button', { name: 'Try again' }).click();
  await until('the second try', () => chatOf(home(), id).messages.filter((m) => m.role === 'user').length === 2);
  await page.close();
}, 30_000);

test('another agent goes on with a chat, and hears what was said', async () => {
  const { id } = await running.say('the word is kestrel');
  await running.owner.call('chats.configure', { chat: id, option: 'mode', value: 'free' });
  const { owner } = running;
  await expect(owner.call('chats.change-agent', { chat: id, agent: 'no.agent' })).rejects.toThrow();
  await owner.call('chats.change-agent', { chat: id, agent: 'claude.agent' });
  expect(chatOf(home(), id)).toMatchObject({ agent: 'claude.agent', session: null, options: [], wants: {}, run: null });
  await owner.call('chats.change-agent', { chat: id, agent: 'base.custom' });
  await running.say('blocks', id);
  const prompt = linesOf(home(), id).flatMap((l) => l.events).findLast((e) => e.type === 'out' && e.what === 'prompt') as { line: string };
  expect(prompt.line).toContain('kestrel');
  await owner.call('chats.send', { chat: id, text: 'count 300 20' });
  await expect(owner.call('chats.change-agent', { chat: id, agent: 'claude.agent' })).rejects.toThrow('at work');
  await owner.call('chats.stop', { chat: id });
}, 30_000);

test('any file can be sent: the agent gets the way to it', async () => {
  const id = await running.owner.call<string>('chats.create', { folder: home(), title: 'Files' });
  const page = await open(id);
  const field = page.getByRole('textbox', { name: 'Message' });
  await field.waitFor();
  const pdf = path.join(folder, 'the plan (1).pdf');
  writeFileSync(pdf, Buffer.from([37, 80, 68, 70, 0, 255, 254, 1]));
  await page.locator('input[type=file]').setInputFiles(pdf);
  await page.locator('[data-chip]').waitFor();
  await field.press('End');
  await page.keyboard.type('blocks');
  await field.press('Enter');
  await until('the answer', () => textOf(chatOf(home(), id)).includes('resource_link'));
  const { chips } = chatOf(home(), id).messages[0]!;
  const found = new Bun.Glob('**/*the-plan*.pdf').scanSync({ cwd: home(), absolute: true }).next().value as string;
  expect(readFileSync(found)).toEqual(readFileSync(pdf));
  expect(chips).toMatchObject([{ kind: 'file', name: 'the plan (1).pdf', type: 'application/octet-stream' }]);
  expect(existsSync(fileURLToPath(new URL(`file://${found}`)))).toBe(true);
  await page.close();
}, 30_000);

test('what waits can be deleted', async () => {
  const id = await running.owner.call<string>('chats.create', { folder: home(), title: 'Waits' });
  await running.owner.call('chats.send', { chat: id, text: 'count 200 30' });
  await running.owner.call('chats.send', { chat: id, text: 'not this' });
  const page = await open(id);
  await page.getByRole('list', { name: 'Queued messages' }).getByRole('button', { name: 'Delete' }).click();
  await until('it is gone', () => chatOf(home(), id).waiting.length === 0);
  expect(await page.getByRole('textbox', { name: 'Message' }).innerText()).not.toContain('not this');
  await running.owner.call('chats.stop', { chat: id });
  await page.close();
}, 30_000);

test('a message that comes while the agent is changed is for the new one', async () => {
  const { id } = await running.say('one');
  const { owner } = running;
  // Another of the same kind, from here to the usual one and back would be the same agent.
  const change = owner.call('chats.change-agent', { chat: id, agent: 'claude.agent' });
  const sent = owner.call('chats.send', { chat: id, text: 'two' });
  await Promise.all([change, sent]);
  await Bun.sleep(200);
  const events = linesOf(home(), id).flatMap((l) => l.events);
  const at = events.findIndex((e) => e.type === 'agent');
  expect(events[at - 1]!.type).toBe('gone');
  // Nothing of the one before runs after it.
  let open = 0;
  for (const e of events.slice(0, at)) open += e.type === 'start' ? 1 : e.type === 'gone' ? -1 : 0;
  expect(open).toBe(0);
  expect(chatOf(home(), id).agent).toBe('claude.agent');
  // An older Vibeness leaves such a chat alone.
  expect(linesOf(home(), id).find((l) => l.events.some((e) => e.type === 'agent'))!.v).toBe(2);
  await owner.call('chats.stop', { chat: id }).catch(() => {});
}, 30_000);
