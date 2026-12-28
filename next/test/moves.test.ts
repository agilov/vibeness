import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import type { CoreOptions } from '../src/base/core.ts';
import { startSite, SITE } from './devtools.ts';
import { accept, AGENT, chatOf, drop, linesOf, Remote, startCore, temp, textOf, until, writeFeature } from './help.ts';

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
  'core.ts': `import { AgentKind, feature, loginIn } from '@vibeness/sdk';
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

test('in both windows: a link is copied, pasted, and the chat is there', async () => {
  const home = path.join(folder, 'windows');
  const [desktop, site] = await Promise.all([
    startCore({ release, home, moves: path.join(home, 'moves'), agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'], careful: { mode: 'ask' } } }),
    startSite(release, path.join(folder, 'windows-tools'), home),
  ]);
  stops.push(desktop.stop, site.stop);
  const context = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const problems: string[] = [];
  const open = async (url: string): Promise<Page> => {
    const page = await context.newPage();
    page.setDefaultTimeout(8_000);
    page.on('pageerror', (e) => problems.push(e.message));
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
