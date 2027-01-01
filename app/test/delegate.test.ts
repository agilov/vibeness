/** An agent hands work to another one, here and on a host, and the user sees it. */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chromium } from 'playwright';
import { mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { ChatSummary } from '../src/base/chat.ts';
import { Program } from '../src/program/program.ts';
import { AGENT, chatOf, drop, freePort, releases, Remote, startCore, statusIn, temp, textOf, until } from './help.ts';

const agent = { ...AGENT, args: [...AGENT.args, '--offers', 'config'], careful: { mode: 'ask' } };
let folder: string;
let release: string;
beforeAll(async () => void ({ one: release } = await releases((folder = temp()))), 30_000);
afterAll(() => drop(folder));

const ask = (question: string, tool = 'tool', to = 'Custom') => `${tool} vibeness--delegate_start ${JSON.stringify({ agent: to, prompt: question })}`;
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
  expect(second!.context).toHaveLength(1);

  // It asks before it does something, also where the profile says otherwise, and asks nobody else.
  await owner.call('chats.configure', { chat: guest!.id, option: 'mode', value: 'free' });
  expect((await say(ask('settings'), id)).answer).toContain(' ask');
  expect((await say(ask('tools'), id)).answer).not.toContain('delegate');
  expect((await say(ask('x', 'tool', 'Nobody'), id)).answer).toContain('There are: Custom');
  const page = new Remote(url, core.admit({ kind: 'project', folder: home }));
  const ofPage = await page.call<string>('chats.create', { folder: home, title: 'page', guestOf: id });
  expect((await say('tools', ofPage)).answer).not.toContain('delegate');
  expect(chatOf(home, ofPage).aside).toBeNull();

  // Within bounds, which begin anew when the user says something.
  await owner.call('settings.set', { feature: 'vibeness--delegate', name: 'most', value: 1 });
  expect((await say(ask('again'), id)).answer).toContain('again');
  await owner.call('chats.remove', { chat: id, sure: true });
  expect(await guests(id)).toEqual([]);
  await stop();
}, 30_000);

test('whom it can hand work to, and what each says of its own plan', async () => {
  const before = process.env.FAKE_AGY;
  process.env.FAKE_AGY = '0';
  const { say, stop } = await start('plans');
  const { answer } = await say('tool vibeness--delegate_agents {}');
  expect(answer).toContain('- Antigravity. Its plan: Gemini Models: week 49% left until 2099-01-04T10:34Z and 5 hours 100% left');
  // Nobody is signed in to that one, and the own one says nothing.
  expect(answer).toMatch(/- Claude Code \(nobody is signed in\)$/m);
  expect(answer).toMatch(/- Custom \(like you\)$/m);
  await stop();
  if (before === undefined) delete process.env.FAKE_AGY; else process.env.FAKE_AGY = before;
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

test('on a host: what is known of it, work there, more of it, and its end', async () => {
  const project = path.join(folder, 'there');
  mkdirSync(project);
  const serverHome = path.join(folder, 'server');
  // Of the server alone: somebody is signed in to Antigravity there.
  process.env.FAKE_AGY = '0';
  const server = new Program({ home: serverHome, release, port: await freePort(), agent, serve: { name: 'box', folder: project }, unsigned: true });
  await server.start();
  delete process.env.FAKE_AGY;
  const home = path.join(folder, 'desk');
  const running = await startCore({ release, home, agent, hosts: true });
  const { owner, say } = running;
  try {
    const { id } = await say('hello');
    const { link } = await new Remote(server.url, server.token).call<{ link: string }>('devices.link');
    const host = await owner.call<string>('hosts.add', { link });
    const there = async () => ((await owner.states())['base.chats'] as ChatSummary[]).filter((c) => c.aside === id);
    const answer = async (text: string) => (await say(text, id)).answer;

    const map = await until('the host in the map', async () => { const said = await answer('tool vibeness--delegate_agents {}'); return said.includes(project) && said; });
    expect(map).toMatch(/This computer\nSystem: .+ cores, \d+ GB[\s\S]*Host “box”\nSystem: .+ cores, \d+ GB.*\nPrograms: .*[\s\S]*Agents: \n- Custom \(like you\)/);
    await owner.call('hosts.note', { id: host, note: '  the one with\nthe GPU ' });
    const noted = await answer('tool vibeness--delegate_agents {}');
    expect(noted).toMatch(/Host “box”\nThe user says: the one with the GPU\nSystem: [\s\S]*free on the disk/);
    expect(await answer('about vibeness--delegate_start')).toContain('the user says: the one with the GPU');
    // The window asks the feature of an agent where its chat is.
    const usage = await fetch(`${running.url}/call`, { method: 'POST', headers: { 'x-token': 'owner' }, body: JSON.stringify({ action: 'antigravity.usage', args: { chat: 'x' }, host }) }).then((r) => r.json());
    expect((usage as any).result?.[0]?.name).toBe('Gemini Models');
    // It stands in what the tool is for, too.
    expect(await answer('about vibeness--delegate_start')).toMatch(/Who is good at what:\n- Custom \(like you\): nothing is noted\n[\s\S]*Where: this computer[\s\S]*Host “box” \(.+\): Custom/);

    const start = (prompt: string, more = {}) => `tool vibeness--delegate_start ${JSON.stringify({ agent: 'Custom', host: 'box', prompt, ...more })}`;
    expect(await answer(start('cwd'))).toBe(`Custom on box answers:\n\n${realpathSync(project)}`);
    expect(await answer(start('remember'))).toContain('cwd|remember');
    const [guest] = await there();
    expect(await there()).toHaveLength(1);
    expect(guest!.isGuest && guest!.id.startsWith(`${host}~`)).toBe(true);
    expect(await answer(start('settings'))).toContain(' ask');
    // Which models there are is known once it was used there, and somebody has looked.
    expect(await answer(start('x', { model: 'BIG' }))).toContain('It is not known which models');
    expect(await answer('tool vibeness--delegate_agents {}')).toMatch(/Host “box”[\s\S]*- Custom \(like you\)\n {2}Models: SMALL/);
    expect(await answer(start('settings', { model: 'BIG' }))).toContain('big low ask');
    expect(await answer(start('x', { model: 'huge' }))).toContain('has no model “huge” there');
    expect(await answer(start('x', { folder: '/nowhere' }))).toContain('There is no folder /nowhere');
    expect(await answer(start('x', { host: 'moon' }))).toContain('There are: box');
    // Later, and nobody has waited.
    expect(await answer(start('count 30 30').replace('tool', 'leave'))).toBe('I go on without it.');
    await until('a message', () => textOf(chatOf(home, id)).startsWith('Custom on box answers'));
    expect(textOf(chatOf(home, id))).toContain('29 30');
    // One that the user keeps as a chat still owes its answer.
    await answer(start('count 25 30').replace('tool', 'leave'));
    await until('its rest', async () => (await there()).every((c) => c.status === 'idle'));
    await owner.call('chats.own', { chat: guest!.id });
    await until('the answer', () => chatOf(home, id).messages.some((m) => /24 25/.test(textOf({ messages: [m] } as never))));
    // With the chat, what goes on there ends.
    const other = (await say('other')).id;
    await say(start('count 3000 10').replace('tool', 'leave'), other);
    const [far] = await until('work there', async () => { const all = ((await owner.states())['base.chats'] as ChatSummary[]).filter((c) => c.aside === other); return all.length > 0 ? all : null; });
    await owner.call('chats.remove', { chat: other, sure: true });
    await until('its end', async () => ((await owner.states())['base.chats'] as ChatSummary[]).every((c) => c.id !== far!.id));
    // Nobody else gets at a chat there in this way.
    await expect(owner.call('vibeness--delegate.said', { guest: id })).rejects.toThrow('no such work');
  } finally {
    await running.stop();
    await server.stop();
  }
}, 60_000);

test('roles of the user, in the background, stopped, and its words', async () => {
  const { say, stop, home, guests } = await start('roles');
  mkdirSync(path.join(home, '.claude/agents'), { recursive: true });
  mkdirSync(path.join(home, '.codex/agents'), { recursive: true });
  writeFileSync(path.join(home, '.claude/agents/critic.md'), '---\nname: Critic\ndescription: >\n  Finds what is\n  wrong\ncolor: red\n---\n\nYou are **strict**.\n');
  writeFileSync(path.join(home, '.codex/agents/tester.toml'), 'name = "tester"\ndescription = "Writes tests"\ndeveloper_instructions = """\nTest it.\n"""\n');
  const { id, answer } = await say('tool vibeness--delegate_agents {}');
  expect(answer).toMatch(/- Critic: Finds what is wrong\n- tester: Writes tests/);
  const order = (more: object) => `tool vibeness--delegate_start ${JSON.stringify({ agent: 'Custom', ...more })}`;
  expect((await say(order({ prompt: 'context', role: 'critic' }), id)).answer).toContain('You are **strict**.');
  expect((await say(order({ prompt: 'context' }), id)).answer).not.toContain('strict');
  expect((await say(order({ prompt: 'x', role: 'nobody' }), id)).answer).toContain('There is no role');

  expect((await say(order({ prompt: 'count 3000 10', run_in_background: true }), id)).answer).toContain('Custom is at work');
  expect((await say(order({ prompt: 'x' }), id)).answer).toContain('is not done with what it has');
  expect((await say('tool vibeness--delegate_stop {"agent":"Custom"}', id)).answer).toBe('Custom was stopped.');
  await until('its rest', async () => (await guests(id))[0]?.status === 'idle');
  const { length } = chatOf(home, id).messages;
  await Bun.sleep(1_300);
  expect(chatOf(home, id).messages).toHaveLength(length);
  await stop();
}, 30_000);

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
  const panel = page.getByRole('region', { name: 'Delegation' });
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
