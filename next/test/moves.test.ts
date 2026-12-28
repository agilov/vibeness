import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import type { CoreOptions } from '../src/base/core.ts';
import { startSite, SITE, withPanel } from './devtools.ts';
import { accept, AGENT, chatOf, drop, linesOf, pickProfile, Remote, startCore, temp, textOf, until, writeFeature } from './help.ts';

const SHOTS = process.env.SHOTS;
let folder: string;
let release: string;
let browser: Browser;
beforeAll(async () => {
  folder = temp();
  [release, browser] = await Promise.all([buildRelease(path.join(folder, 'r'), '1'), chromium.launch()]);
}, 30_000);
const stops: Array<() => unknown> = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});
afterAll(async () => {
  await browser.close();
  drop(folder);
});

/** An agent whose login is a folder, and which remembers in it what was said. */
const MINE = {
  'core.ts': `import { AgentKind, feature, loginIn } from '@vibeness/sdk/internal';
    const { env, login } = loginIn('MEMORY', '.no-such-login', []);
    export default feature((v) => v.add(AgentKind, { title: 'Mine', env, login, careful: { mode: 'ask' }, command: () => (${JSON.stringify({ command: AGENT.command, args: [...AGENT.args, '--memory-in', 'MEMORY', '--can', 'resume', '--offers', 'config'] })}) }, { name: 'agent' }));`,
};
const LOGIN = { settings: [
  { id: 'login', name: 'Login', type: 'choice', per: 'profile', default: 'own', choices: [{ id: 'own', name: 'Own' }, { id: 'folder', name: 'Folder' }] },
  { id: 'path', name: 'Folder', type: 'folder', per: 'profile' },
], clients: ['project'] };

let made = 0;
/** Two cores of one user: the desktop, and the DevTools of a project. */
async function pair(options: Partial<CoreOptions> = {}) {
  const at = path.join(folder, `pair-${++made}`);
  const project = path.join(at, 'project');
  const moves = path.join(at, 'moves');
  mkdirSync(project, { recursive: true });
  const begin = async (name: string) => {
    const home = path.join(at, name);
    if (!existsSync(path.join(home, 'user-features/mine'))) writeFeature(path.join(home, 'user-features'), 'mine', MINE, LOGIN);
    const running = await startCore({ release, home, moves, ...options });
    stops.push(running.stop);
    if ((await running.info('mine'))?.needs === 'new') await accept(running.owner, 'mine');
    const say = async (client: Remote, chat: string, text: string) => {
      const before = chatOf(home, chat).messages.length;
      await client.call('chats.send', { chat, text });
      await until(`an answer to ${text}`, () => chatOf(home, chat).messages.length >= before + 2 && !chatOf(home, chat).run?.working);
      return chatOf(home, chat).messages.at(-1)!.error ?? textOf(chatOf(home, chat));
    };
    const ids = async (client: Remote) => ((await client.states())['base.chats'] as Array<{ id: string }>).map((c) => c.id);
    return { ...running, home, say, ids };
  };
  const [desktop, tools] = await Promise.all([begin('desktop'), begin('tools')]);
  const page = new Remote(tools.url, tools.core.admit({ kind: 'project', folder: project }));
  return { desktop, tools, page, project, moves, begin };
}
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test('there and back: everything that was said, the files, the session and the login', async () => {
  const { desktop, tools, page, project } = await pair();
  const { owner } = desktop;
  const chat = await owner.call<string>('chats.create', { folder: project, title: 'The cart', agent: 'mine.agent' });
  await owner.call('chats.send', { chat, text: 'one', chips: [{ kind: 'file', name: 'x.png', type: 'image/png', data: PNG }] });
  await until('the answer', () => chatOf(desktop.home, chat).messages.length === 2 && !chatOf(desktop.home, chat).run?.working);
  const before = chatOf(desktop.home, chat);
  const link = await owner.call<string>('chats.offer', { chat });
  expect(await owner.call<string>('chats.offer', { chat })).toBe(link);
  // Whatever would be written now would be missing there.
  for (const [action, args] of [['send', { text: 'x' }], ['rename', { title: 'x' }], ['configure', { option: 'model', value: 'big' }]] as const)
    await expect(owner.call(`chats.${action}`, { chat, ...args })).rejects.toThrow('being moved');
  expect((await owner.states())['base.offered']).toEqual([chat]);

  expect(await page.call<string>('chats.receive', { link })).toBe(chat);
  await until('it is gone here', async () => !(await desktop.ids(owner)).includes(chat));
  expect(await tools.ids(page)).toEqual([chat]);
  const there = chatOf(tools.home, chat);
  expect(there.messages.map(({ parts, at, chips }) => ({ parts, at, chips }))).toEqual(before.messages.map(({ parts, at, chips }) => ({ parts, at, chips })));
  expect(there).toMatchObject({ title: 'The cart', session: before.session, from: { kind: 'page' }, login: expect.stringContaining('desktop') });
  const file = there.messages[0]!.chips![0] as { id: string };
  expect((await fetch(`${tools.url}/file?chat=${chat}&id=${file.id}&token=${page.token}`)).status).toBe(200);
  expect(JSON.stringify(linesOf(tools.home, chat))).not.toContain('/mcp/');
  // It knows what was said, because it has the login from there.
  expect(await tools.say(page, chat, 'remember')).toContain('one');

  const back = await page.call<string>('chats.offer', { chat });
  await expect(page.call('chats.receive', { link })).rejects.toThrow('already');
  expect(await owner.call<string>('chats.receive', { link: ` ${back}\n` })).toBe(chat);
  await until('it is gone there', async () => (await tools.ids(page)).length === 0);
  expect(chatOf(desktop.home, chat)).toMatchObject({ login: null, from: { kind: 'page' } });
  expect(chatOf(desktop.home, chat).messages).toHaveLength(4);
  // Somebody on the page could have written in it, until the owner says otherwise.
  expect(await desktop.say(owner, chat, 'settings')).toContain('ask');
  await owner.call('chats.trust', { chat });
  expect(chatOf(desktop.home, chat).from).toBeNull();
  await owner.call('chats.configure', { chat, option: 'mode', value: 'free' });
  expect(await desktop.say(owner, chat, 'settings')).toContain('free');
}, 30_000);

test('one offer is for one taker, and it can be taken back', async () => {
  const { desktop, tools, page, project, moves, begin } = await pair();
  const { owner } = desktop;
  const make = (title: string) => owner.call<string>('chats.create', { folder: project, title });
  const chat = await make('a');
  const link = await owner.call<string>('chats.offer', { chat });
  await owner.call('chats.keep', { chat });
  await expect(page.call('chats.receive', { link })).rejects.toThrow('not offered any more');
  await owner.call('chats.rename', { chat, title: 'still here' });
  // The same link pasted where it comes from.
  const own = await owner.call<string>('chats.offer', { chat });
  expect(await owner.call<string>('chats.receive', { link: own })).toBe(chat);
  expect((await owner.states())['base.offered']).toEqual([]);

  const third = await begin('third');
  const again = await owner.call<string>('chats.offer', { chat });
  const all = await Promise.allSettled([page.call('chats.receive', { link: again }), third.owner.call('chats.receive', { link: again })]);
  expect(all.map((a) => a.status).sort()).toEqual(['fulfilled', 'rejected']);
  await until('one of them has it', async () => !(await desktop.ids(owner)).includes(chat));
  await expect(owner.call('chats.keep', { chat })).rejects.toThrow();
  expect([...(await tools.ids(page)), ...(await third.ids(third.owner))]).toEqual([chat]);
  await expect(third.owner.call('chats.receive', { link: again })).rejects.toThrow('moved already');
  expect(readdirSync(moves).filter((n) => !n.endsWith('.taken'))).toEqual([]);
  for (const wrong of ['', 'x', 'vibeness://move/../../../etc/passwd', `vibeness://move/${'a'.repeat(22)}`]) await expect(page.call('chats.receive', { link: wrong })).rejects.toThrow(/not a link|not offered/);
}, 30_000);

test('the old owner need not be there, and ending in the middle loses nothing', async () => {
  const { desktop, tools, page, project, moves, begin } = await pair();
  const [first, second] = await Promise.all(['a', 'b'].map((title) => desktop.owner.call<string>('chats.create', { folder: project, title })));
  await desktop.say(desktop.owner, first!, 'hello');
  const link = await desktop.owner.call<string>('chats.offer', { chat: first });
  await desktop.owner.call('chats.offer', { chat: second });
  await desktop.stop();
  await page.call('chats.receive', { link });
  // As if the core had ended right after it had taken it, and right before.
  await tools.stop();
  const chats = path.join(tools.home, 'data/chats');
  const [token] = readdirSync(moves).filter((n) => n.endsWith('.taken')).map((n) => n.replace('.taken', ''));
  writeFileSync(path.join(chats, `${first}.jsonl.${token}.coming`), readFileSync(path.join(chats, `${first}.jsonl`)));
  drop(path.join(chats, `${first}.jsonl`));
  writeFileSync(path.join(chats, `${second}.jsonl.${'x'.repeat(22)}.coming`), '{}');
  const [again, home] = await Promise.all([begin('tools'), begin('desktop')]);
  expect(await again.ids(again.owner)).toEqual([first!]);
  expect(chatOf(again.home, first!).messages).toHaveLength(2);
  expect(readdirSync(chats).filter((n) => n.endsWith('.coming'))).toEqual([]);
  // The one that nobody has taken is here, and still offered.
  expect(await home.ids(home.owner)).toEqual([second!]);
  expect((await home.owner.states())['base.offered']).toEqual([second!]);
}, 30_000);

test('what cannot be moved says why, and stays', async () => {
  const { desktop, tools, page, project } = await pair();
  const { owner } = desktop;
  const outside = await owner.call<string>('chats.create', { folder: desktop.home, title: 'Outside' });
  const link = await owner.call<string>('chats.offer', { chat: outside });
  await expect(page.call('chats.receive', { link })).rejects.toThrow('not in this project');
  expect(await desktop.ids(owner)).toContain(outside);
  const busy = await owner.call<string>('chats.create', { folder: project, title: 'Busy' });
  await owner.call('chats.send', { chat: busy, text: 'count 200 30' });
  await until('it works', () => chatOf(desktop.home, busy).run?.working);
  await expect(owner.call('chats.offer', { chat: busy })).rejects.toThrow('at work');
  // A page moves neither what is not its own, nor what the owner has begun.
  const theirs = await tools.owner.call<string>('chats.create', { folder: project, title: 'Of the owner' });
  await expect(page.call('chats.offer', { chat: theirs })).rejects.toThrow('chat of the owner');
  await expect(page.call('chats.trust', { chat: theirs })).rejects.toThrow('Only');
  // No profile there has this login; with one that has it, it says which.
  const mine = await page.call<string>('chats.create', { folder: project, title: 'x', agent: 'mine.agent' });
  await tools.say(page, mine, 'one');
  const back = await page.call<string>('chats.offer', { chat: mine });
  await expect(owner.call('chats.receive', { link: back })).rejects.toThrow('No profile has the login');
  const work = await owner.call<string>('profiles.add', { name: 'Work', folder: project });
  const login = path.join(tools.home, 'data/profiles/default/private/mine');
  await owner.call('settings.set', { feature: 'mine', name: 'login', value: 'folder' }, work);
  await owner.call('settings.set', { feature: 'mine', name: 'path', value: login }, work);
  await expect(owner.call('chats.receive', { link: back })).rejects.toThrow('login of the profile Work');
  expect(await owner.call<string>('chats.receive', { link: back }, work)).toBe(mine);
  expect(await desktop.say(owner, mine, 'remember')).toContain('one');
}, 30_000);

test('trusted and moved again, it can be used on the page, and is limited anew', async () => {
  const { desktop, tools, page, project } = await pair();
  const { owner } = desktop;
  const chat = await page.call<string>('chats.create', { folder: project, title: 'x' });
  await tools.say(page, chat, 'hello');
  await owner.call('chats.receive', { link: await page.call('chats.offer', { chat }) });
  await owner.call('chats.trust', { chat });
  // At once, before the other one has looked.
  await page.call('chats.receive', { link: await owner.call('chats.offer', { chat }) });
  expect(chatOf(tools.home, chat).from).toEqual({ kind: 'page' });
  expect(await tools.say(page, chat, 'settings')).toContain('ask');
  await page.call('chats.offer', { chat });
}, 30_000);

test('what cannot be read here stays where it is; an old move is known for ever', async () => {
  const { desktop, tools, page, project, moves, begin } = await pair();
  const { owner } = desktop;
  const [chat, second] = await Promise.all(['a', 'b'].map((title) => owner.call<string>('chats.create', { folder: project, title })));
  const link = await owner.call<string>('chats.offer', { chat });
  const file = path.join(desktop.home, 'data/chats', `${chat}.jsonl`);
  const text = readFileSync(file, 'utf8');
  writeFileSync(file, text.replace(/"v":\d+/, '"v":99'));
  await expect(page.call('chats.receive', { link })).rejects.toThrow('newer Vibeness');
  writeFileSync(file, `${text}{"n":7,"events":[]}\n`);
  await expect(page.call('chats.receive', { link })).rejects.toThrow('cannot be read');
  writeFileSync(file, text);
  const old = await owner.call<string>('chats.offer', { chat: second });
  await desktop.stop();
  await page.call('chats.receive', { link: old });
  for (const name of readdirSync(moves)) utimesSync(path.join(moves, name), new Date(0), new Date(0));
  await tools.stop();
  await begin('tools');
  const again = await begin('desktop');
  expect(await again.ids(again.owner)).toEqual([chat!]);
}, 30_000);

test('an offer that failed leaves the chat as it was, and a lost one is laid out again', async () => {
  const { desktop, page, project, moves } = await pair();
  const { owner } = desktop;
  const chat = await owner.call<string>('chats.create', { folder: project, title: 'a' });
  writeFileSync(moves, '');
  await expect(owner.call('chats.offer', { chat })).rejects.toThrow();
  await owner.call('chats.rename', { chat, title: 'b' });
  drop(moves);
  const link = await owner.call<string>('chats.offer', { chat });
  for (const name of readdirSync(moves)) drop(path.join(moves, name));
  expect(await owner.call<string>('chats.offer', { chat })).toBe(link);
  expect(await page.call<string>('chats.receive', { link })).toBe(chat);
  // One that goes with its profile is not offered any more.
  const work = await owner.call<string>('profiles.add', { name: 'Work', folder: project });
  const other = await owner.call<string>('chats.create', { folder: project, title: 'c' }, work);
  const gone = await owner.call<string>('chats.offer', { chat: other }, work);
  await owner.call('profiles.remove', { id: work, sure: true });
  await expect(page.call('chats.receive', { link: gone })).rejects.toThrow('not offered any more');
}, 30_000);

test('the agent has ended before the link is there, and subagents at work are not cut off', async () => {
  const { desktop, page, project } = await pair({ agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'], careful: { mode: 'ask' } } });
  const { owner } = desktop;
  const team = await owner.call<string>('chats.create', { folder: project, title: 'team', agent: 'base.custom' });
  await owner.call('chats.send', { chat: team, text: 'team' });
  await until('a subagent', () => chatOf(desktop.home, team).subagents.length > 0);
  await expect(owner.call('chats.offer', { chat: team })).rejects.toThrow('at work');
  // One that does not want to end.
  const stubborn = path.join(desktop.home, 'stubborn.sh');
  const mark = path.join(desktop.home, 'pid');
  writeFileSync(stubborn, `trap '' TERM\necho $$ > ${mark}\n${[AGENT.command, ...AGENT.args].map((a) => `'${a}'`).join(' ')}\nsleep 30\n`);
  writeFeature(path.join(desktop.home, 'user-features'), 'slow', { 'core.ts': `import { AgentKind, feature } from '@vibeness/sdk'; export default feature((v) => v.add(AgentKind, { title: 'Slow', careful: { mode: 'ask' }, command: () => ({ command: 'sh', args: ['${stubborn}'] }) }, { name: 'agent' }));` });
  await accept(owner, 'slow');
  const chat = await owner.call<string>('chats.create', { folder: project, title: 'slow', agent: 'slow.agent' });
  await desktop.say(owner, chat, 'hello');
  await owner.call('chats.offer', { chat });
  expect(() => process.kill(Number(readFileSync(mark, 'utf8')), 0)).toThrow();
  expect(await desktop.ids(page)).toEqual([]);
}, 30_000);

test('a journal from elsewhere leads to no other file, and its limits are its own', async () => {
  const { desktop, page, project, moves } = await pair();
  const { owner } = desktop;
  const from = path.join(moves, '../evil');
  mkdirSync(from, { recursive: true });
  mkdirSync(moves, { recursive: true });
  writeFileSync(path.join(from, 'secret.txt'), 'SECRET');
  const evil = (folder: string) => writeFileSync(path.join(from, 'evil.jsonl'), `${JSON.stringify({ n: 1, v: 1, at: 1, events: [{ type: 'created', id: 'evil', folder, title: 'x', login: '/somewhere' }, { type: 'user', id: 'u', text: '\uFFFC', context: [], chips: [{ kind: 'file', id: '../../../../../evil/secret.txt', name: 'x', type: 'text/plain' }] }] })}\n`);
  const token = 'e'.repeat(22);
  writeFileSync(path.join(moves, `${token}.offer`), JSON.stringify({ v: 1, chat: 'evil', title: 'x', folder: project, agent: null, login: null, profile: 'x', from }));
  evil('/');
  await expect(page.call('chats.receive', { link: `vibeness://move/${token}` })).rejects.toThrow('not in this project');
  evil(project);
  await owner.call('chats.receive', { link: `vibeness://move/${token}` });
  expect(chatOf(desktop.home, 'evil').login).toBeNull();
  expect((await fetch(`${desktop.url}/file?chat=evil&id=${encodeURIComponent('../../../../../evil/secret.txt')}&token=owner`)).status).toBe(404);
}, 30_000);

test('in both windows: a link is copied, pasted, and the chat is there', async () => {
  const home = path.join(folder, 'windows');
  const [desktop, site] = await Promise.all([
    startCore({ release, home, moves: path.join(home, 'moves'), agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'], careful: { mode: 'ask' } } }),
    startSite(release, path.join(folder, 'windows-tools'), SITE, home),
  ]);
  stops.push(desktop.stop, site.stop);
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const problems: string[] = [];
  const open = async (url: string): Promise<Page> => {
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    page.on('pageerror', (e) => problems.push(e.message));
    await withPanel(page);
    await page.goto(url);
    return page;
  };
  const shot = (page: Page, what: string) => SHOTS && page.screenshot({ path: path.join(SHOTS, `moves-${what}.png`) });
  const paste = (at: Page) => at.evaluate(() => {
    const data = new DataTransfer();
    return navigator.clipboard.readText().then((text) => {
      data.setData('text/plain', text);
      document.querySelector('[aria-label="Message"]')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
  });
  const chat = await desktop.owner.call<string>('chats.create', { folder: SITE, title: 'Fix the title' });
  await desktop.say('hello', chat);
  const window = await open(`${desktop.url}/#owner`);
  await window.getByRole('button', { name: 'idle Fix the title' }).click({ button: 'right' });
  await shot(window, 'menu');
  await window.getByRole('menuitem', { name: 'Move to Web DevTools' }).click();
  await window.getByText('The link is copied.').waitFor();
  // Out of sight is not gone.
  await desktop.owner.call('profiles.add', { name: 'Work', folder: SITE });
  await pickProfile(window, 'Work');
  await Bun.sleep(300);
  expect(await window.getByText('is in Web DevTools now').count()).toBe(0);
  await pickProfile(window, 'Personal');
  await window.getByRole('button', { name: 'idle Fix the title' }).click();
  await window.getByText('The link is copied.').waitFor();
  await shot(window, 'offered');

  const panel = await open(`${site.url}/__vibeness/panel`);
  await panel.getByLabel('Message', { exact: true }).click();
  await panel.bringToFront();
  await paste(panel);
  await panel.getByText('hello', { exact: true }).first().waitFor();
  await shot(panel, 'arrived');
  await window.getByText('“Fix the title” is in Web DevTools now').waitFor();
  await shot(window, 'gone');

  const back = await new Remote(site.core, site.token).call<string>('chats.offer', { chat });
  await panel.getByRole('button', { name: 'Keep it here' }).waitFor();
  await window.bringToFront();
  await window.evaluate((text) => navigator.clipboard.writeText(text), back);
  await window.getByLabel('Message', { exact: true }).click();
  await paste(window);
  await window.getByRole('button', { name: 'Trust it' }).waitFor();
  await shot(window, 'back');
  await window.getByRole('button', { name: 'Trust it' }).click();
  await window.getByRole('button', { name: 'Trust it' }).waitFor({ state: 'detached' });
  // Text that is no link is text.
  await window.evaluate(() => navigator.clipboard.writeText('just words'));
  await paste(window);
  await window.getByLabel('Message', { exact: true }).getByText('just words').waitFor();
  expect(problems).toEqual([]);
  await context.close();
}, 60_000);
