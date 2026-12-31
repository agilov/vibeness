/** An agent asks another one, and the user sees it. */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chromium } from 'playwright';
import path from 'node:path';
import type { ChatSummary } from '../src/base/chat.ts';
import { AGENT, chatOf, drop, releases, Remote, startCore, statusIn, temp, textOf, until } from './help.ts';

const agent = { ...AGENT, args: [...AGENT.args, '--offers', 'config'], careful: { mode: 'ask' } };
let folder: string;
let release: string;
beforeAll(async () => void ({ one: release } = await releases((folder = temp()))), 30_000);
afterAll(() => drop(folder));

const ask = (question: string, tool = 'tool', to = 'Custom') => `${tool} vibeness--guests_ask ${JSON.stringify({ agent: to, question })}`;
const start = async (name: string) => {
  const home = path.join(folder, name);
  const running = await startCore({ release, home, agent });
  const guests = async (chat: string) => ((await running.owner.states())['base.chats'] as ChatSummary[]).filter((c) => c.aside === chat);
  return { ...running, home, guests };
};

test('a question, its answer, and what the one who is asked may do', async () => {
  const { owner, say, stop, home, guests, url, core } = await start('asks');
  const { id, answer } = await say(ask('hello there'));
  expect(answer).toBe('Custom answers:\n\nhello there (1)');
  const [guest] = await guests(id);
  expect(guest).toMatchObject({ isGuest: true, title: 'hello there' });
  expect((await owner.states())['sidebar.layout'].items).toEqual([{ chat: id }]);

  // The same conversation goes on, and it has heard once what is expected of it.
  expect((await say(ask('remember'), id)).answer).toContain('hello there|remember');
  expect(await guests(id)).toHaveLength(1);
  const [first, , second] = chatOf(home, guest!.id).messages;
  expect(first!.context?.some((c) => c.text.includes('Do not change any files'))).toBe(true);
  expect(second!.context ?? []).toEqual([]);

  // It asks before it does something, also where the profile says otherwise, and asks nobody else.
  await owner.call('chats.configure', { chat: guest!.id, option: 'mode', value: 'free' });
  expect((await say(ask('settings'), id)).answer).toContain(' ask');
  expect((await say(ask('tools'), id)).answer).not.toContain('guests');
  expect((await say(ask('x', 'tool', 'Nobody'), id)).answer).toContain('There are: Custom');
  const page = new Remote(url, core.admit({ kind: 'project', folder: home }));
  const ofPage = await page.call<string>('chats.create', { folder: home, title: 'page', guestOf: id });
  expect((await say('tools', ofPage)).answer).not.toContain('guests');
  expect(chatOf(home, ofPage).aside).toBeNull();

  // Within bounds, which begin anew when the user says something.
  await owner.call('settings.set', { feature: 'vibeness--guests', name: 'most', value: 1 });
  expect((await say(ask('again'), id)).answer).toContain('again');
  await owner.call('chats.remove', { chat: id, sure: true });
  expect(await guests(id)).toEqual([]);
  await stop();
}, 30_000);

test('an answer that comes later finds the one who has asked, unless the user has stopped it', async () => {
  const { owner, say, stop, home, guests } = await start('later');
  const { id, answer } = await say(ask('count 40 30', 'leave'));
  expect(answer).toBe('I go on without it.');
  await until('a message', () => chatOf(home, id).messages.length === 4 && statusIn(home, id) === 'idle');
  expect(textOf(chatOf(home, id), 2)).toMatch(/^Custom answers:\n\n1 2 [\s\S]*39 40$/);
  await Bun.sleep(1_300);
  expect(chatOf(home, id).messages).toHaveLength(4);

  await owner.call('chats.send', { chat: id, text: ask('count 3000 10') });
  const [guest] = await until('the guest works', async () => { const all = await guests(id); return all[0]?.status === 'working' ? all : null; });
  await owner.call('chats.stop', { chat: id });
  // The agent of the tests does not hear of it before its call is over, as some real ones.
  await owner.call('chats.stop', { chat: guest!.id });
  await until('both rest', async () => statusIn(home, id) === 'idle' && statusIn(home, guest!.id) === 'idle');
  expect(chatOf(home, id).messages.at(-1)!.stopped).toBe(true);
  const { length } = chatOf(home, id).messages;
  await Bun.sleep(1_500);
  expect(chatOf(home, id).messages).toHaveLength(length);
  await stop();
}, 30_000);

test('an answer that nobody wants any more does not come, and none is lost', async () => {
  const { owner, say, stop, home, guests } = await start('odd');
  const messages = (id: string) => chatOf(home, id).messages.length;
  const rests = (id: string) => until('rest', () => statusIn(home, id) === 'idle');

  // Stopped, and at once something else.
  const one = (await say('one')).id;
  await owner.call('chats.send', { chat: one, text: ask('count 60 30') });
  await until('the guest works', async () => (await guests(one))[0]?.status === 'working');
  await owner.call('chats.stop', { chat: one });
  await owner.call('chats.send', { chat: one, text: 'something else' });
  await until('the other answer', () => textOf(chatOf(home, one)).startsWith('something else'));
  await rests(one);
  await Bun.sleep(1_500);
  expect(textOf(chatOf(home, one))).toMatch(/^something else/);

  // Put away.
  const two = (await say(ask('count 60 30', 'leave'))).id;
  await owner.call('chats.archive', { chat: two, on: true });
  await until('the guest is stopped', async () => (await guests(two))[0]?.status === 'idle');
  await Bun.sleep(1_300);
  expect([chatOf(home, two).isArchived, messages(two)]).toEqual([true, 2]);

  // Kept as a chat of its own before the answer has come.
  const three = (await say(ask('count 20 30', 'leave'))).id;
  const [kept] = await guests(three);
  await rests(kept!.id);
  await owner.call('chats.own', { chat: kept!.id });
  await until('the answer', () => messages(three) === 4);
  expect(textOf(chatOf(home, three), 2)).toContain('19 20');

  // Vibeness ends while somebody answers.
  const four = (await say(ask('count 3000 10', 'leave'))).id;
  await stop();
  const again = await startCore({ release, home, agent });
  await Bun.sleep(2_500);
  expect(messages(four)).toBe(2);
  expect((await again.say('hello', four)).answer).toContain('hello');
  await again.stop();
}, 40_000);

test('in the window: who was asked, what it wants, what they said', async () => {
  const { url, say, stop, home } = await start('window');
  const { id } = await say('hello');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
  page.setDefaultTimeout(4_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto(`${url}/#owner`);
  await page.getByRole('button', { name: 'idle hello', exact: true }).click();
  await page.getByRole('textbox', { name: 'Message' }).fill(ask('ask'));
  await page.keyboard.press('Enter');
  const line = page.getByRole('button', { name: /needs your answer/ });
  await line.waitFor();
  await page.getByRole('button', { name: 'Allow' }).waitFor();
  await line.click();
  const panel = page.getByRole('region', { name: 'Agents together' });
  expect(await page.getByRole('button', { name: 'Allow' }).count()).toBe(1);
  await panel.getByRole('button', { name: 'Allow' }).click();
  await panel.getByText('You said yes').waitFor();
  await until('the answer', () => /You said yes/.test(textOf(chatOf(home, id))));
  await line.waitFor({ state: 'detached' });
  await page.getByRole('log').first().getByText('Used 1 tool').click();
  await panel.getByRole('button', { name: 'Keep as a chat' }).click();
  await page.locator('.desk-title').getByText('ask', { exact: true }).waitFor();
  expect(problems).toEqual([]);
  await browser.close();
  await stop();
}, 30_000);
