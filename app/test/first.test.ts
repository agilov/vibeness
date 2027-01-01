import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import { Program } from '../src/program/program.ts';
import { accept, drop, freePort, releases, Remote, temp, until, willPick, writeFeature, newLogin } from './help.ts';

const SHOTS = process.env.SHOTS;
let folder: string;
let release: string;
let browser: Browser;
const HOME = process.env.HOME;
beforeAll(async () => {
  folder = temp();
  ({ one: release } = await releases(folder));
  browser = await chromium.launch();
}, 30_000);
afterAll(async () => {
  await browser.close();
  process.env.HOME = HOME;
  drop(folder);
});

/** As on a computer where Vibeness has never been. The agents are the fake ones of the tests. */
async function begin(name: string) {
  const home = path.join(folder, name);
  const user = path.join(home, 'user');
  mkdirSync(user, { recursive: true });
  process.env.HOME = user;
  const program = new Program({ home: path.join(home, 'vibeness'), release, port: await freePort() });
  await program.start();
  const owner = new Remote(program.url, program.token);
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.setDefaultTimeout(5_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  const shot = (what: string) => SHOTS && page.screenshot({ path: path.join(SHOTS, `first-${what}.png`) });
  await page.goto(`${program.url}/#${program.token}`);
  return { user, program, owner, page, problems, shot, end: () => page.close().then(() => program.stop()) };
}

test('the first start: an agent, signing in, a folder, and it is over', async () => {
  const { user, owner, page, problems, shot, end } = await begin('new');
  // The fake one keeps its login only in a folder of its own.
  await newLogin(owner, 'claude');
  await page.getByRole('heading', { name: 'Pick an agent to work with' }).waitFor();
  const claude = page.getByRole('button', { name: /^Claude Code/ });
  await claude.getByText('Not signed in').waitFor();
  await shot('agents');
  await claude.click();
  await page.getByRole('heading', { name: 'Set up Claude Code' }).waitFor();
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('.xterm-rows').getByText('Who are you?').waitFor();
  await page.keyboard.type('ann@example.com');
  await page.keyboard.press('Enter');
  await page.getByText('Signed in as ann@example.com').waitFor();
  await shot('signed-in');
  // Loaded again in the middle, it begins again and knows who is signed in.
  await page.reload();
  await claude.getByText('Ready').waitFor();
  await claude.click();
  await expect(owner.call('first.folder', { folder: '~/not/there' })).rejects.toThrow('There is no folder');
  expect(existsSync(path.join(user, 'not'))).toBe(false);
  // The dialog is closed without a choice; then there is none, and the path can be written.
  const field = page.getByRole('button', { name: /^Folder:/ });
  willPick('');
  await field.click();
  await page.getByRole('button', { name: 'Folder: ~/Vibeness' }).waitFor();
  expect(await page.getByRole('alert').count()).toBe(0);
  willPick('none');
  await field.click();
  await page.getByRole('alert').getByText('Write the path').waitFor();
  await page.getByRole('textbox', { name: 'Folder', exact: true }).fill('~/Vibeness');
  await shot('folder');
  await page.getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByLabel('Message', { exact: true }).waitFor();
  await page.locator('.choices').getByRole('button', { name: 'Agent: Claude Code' }).waitFor();
  expect(existsSync(path.join(user, 'Vibeness'))).toBe(true);
  expect((await owner.states())['base.profiles'][0]).toMatchObject({ folder: path.join(user, 'Vibeness'), agent: 'claude.agent' });
  await page.reload();
  await page.getByLabel('Message', { exact: true }).waitFor();
  expect(await page.getByRole('heading', { name: 'Pick an agent' }).count()).toBe(0);
  expect(problems).toEqual([]);
  await end();
}, 40_000);

test('it can be skipped, and does not come to whoever has chats', async () => {
  const { page, owner, end } = await begin('skips');
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByLabel('Message', { exact: true }).waitFor();
  expect((await owner.states())['first.done']).toBe(true);
  await end();

  const other = await begin('chats');
  await other.page.getByRole('heading', { name: 'Pick an agent' }).waitFor();
  await other.owner.call('chats.create', { folder: '/tmp', title: 'from before' });
  await other.page.getByRole('button', { name: 'idle from before' }).waitFor();
  await other.page.getByLabel('Message', { exact: true }).waitFor();
  await other.end();

  // Whoever asks for a chat gets one, wherever they ask.
  const asks = await begin('asks');
  await asks.page.getByRole('heading', { name: 'Pick an agent' }).waitFor();
  await asks.page.keyboard.press('ControlOrMeta+n');
  await asks.page.getByLabel('Message', { exact: true }).waitFor();
  await until('the end of the first steps', async () => (await asks.owner.states())['first.done'] === true);
  await asks.end();
}, 40_000);

test('an agent that is not there is installed with one click, in the terminal', async () => {
  const { owner, page, problems, shot, end } = await begin('install');
  const program = path.join(folder, 'install', 'mine');
  writeFeature(path.join(folder, 'install/vibeness/user-features'), 'mine', {
    'core.ts': `import { existsSync } from 'node:fs'; import { AgentKind, feature } from '@vibeness/sdk'; export default feature((v) => { v.add(AgentKind, { title: 'Mine', signIn: 'true', command: () => existsSync('${program}') ? { command: '${program}', args: [] } : { missing: 'Mine is not installed', install: 'touch ${program}' } }, { name: 'agent' }); });`,
  });
  await accept(owner, 'mine');
  await page.getByRole('button', { name: /^Mine/ }).click();
  await page.getByText('Mine is not installed').waitFor();
  expect(await page.getByRole('button', { name: 'Go on' }).isDisabled()).toBe(true);
  await shot('install');
  await page.getByRole('button', { name: 'Install' }).click();
  await until('it to be there', () => page.getByRole('button', { name: 'Go on' }).isEnabled());
  expect(existsSync(program)).toBe(true);
  expect(problems).toEqual([]);
  await end();
}, 20_000);
