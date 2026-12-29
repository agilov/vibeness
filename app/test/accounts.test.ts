import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { startCore, accept, drop, PLAIN_SHELL, Remote, temp, until, writeFeature, openSettings, pickProfile } from './help.ts';

const SHOTS = process.env.SHOTS;
const NAMES = ['SHELL', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_HOME', 'FAKE_OLD', 'FAKE_AGY'];
const usual = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]));
let folder: string;
let release: string;
let home: string;
let browser: Browser;
let running: Awaited<ReturnType<typeof startCore>>;
let owner: Remote;
let work: string;

beforeAll(async () => {
  folder = temp();
  release = await buildRelease(path.join(folder, 'r'), '1');
  browser = await chromium.launch();
}, 30_000);
afterAll(async () => {
  await browser.close();
  drop(folder);
});
beforeEach(async () => {
  for (const name of NAMES) delete process.env[name];
  process.env.SHELL = PLAIN_SHELL;
  home = temp();
  running = await startCore({ release, home });
  ({ owner } = running);
  work = await owner.call<string>('profiles.add', { name: 'Work' });
  for (const feature of ['claude', 'codex']) await owner.call('settings.set', { feature, name: 'login', value: 'own' }, work);
});
afterEach(async () => {
  for (const context of browser.contexts()) await context.close();
  await running.stop();
  for (const name of NAMES) if (usual[name] === undefined) delete process.env[name]; else process.env[name] = usual[name];
  drop(home);
});

/** The folder of the login that belongs to the profile alone. */
const loginOf = (feature: string, profile = work) => {
  const at = path.join(home, 'data/profiles', profile, 'private', feature);
  mkdirSync(at, { recursive: true });
  return path.join(at, 'login');
};
const account = (agent: string, profile?: string) => owner.call('agents.account', { agent: `${agent}.agent` }, profile);

async function open() {
  const context = await browser.newContext({ viewport: { width: 1200, height: 860 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  page.setDefaultTimeout(5_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('ERR_') && problems.push(m.text()));
  await page.goto(`${running.url}/#owner`);
  await pickProfile(page, 'Work');
  await openSettings(page, 'Features');
  return { page, problems };
}
const row = (page: Page, id: string) => page.locator(`[data-feature=${id}]`).getByRole('group', { name: 'Login' });
/** Its line, which says the most important and opens the rest. */
const line = (page: Page, id: string) => page.locator(`[data-feature=${id}] .mgr-row`);
const unfold = (page: Page, id: string) => page.locator(`[data-feature=${id}] [aria-expanded]`).first().click();
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `accounts-${name}.png`) });
};

test('each agent says who is signed in, for each profile', async () => {
  expect(await account('claude')).toEqual({ signedIn: false });
  expect(await account('codex')).toEqual({ signedIn: false });
  writeFileSync(loginOf('claude'), 'ann@work.example');
  expect(await account('claude', work)).toEqual({ signedIn: true, name: 'ann@work.example · max' });
  expect(await account('claude')).toEqual({ signedIn: false });
  // Codex shows a part of the key, and nobody else should.
  writeFileSync(loginOf('codex'), 'an API key - sk-1***9');
  expect(await account('codex', work)).toEqual({ signedIn: true, name: 'an API key' });
  writeFileSync(loginOf('codex'), 'ChatGPT');
  expect(await account('codex', work)).toEqual({ signedIn: true, name: 'ChatGPT' });
  // A folder that the user has chosen, and one that is not chosen yet.
  await owner.call('settings.set', { feature: 'claude', name: 'login', value: 'folder' }, work);
  expect(await account('claude', work)).toBeNull();
  await owner.call('settings.set', { feature: 'claude', name: 'path', value: home }, work);
  expect(await account('claude', work)).toEqual({ signedIn: false });
  await expect(owner.call('agents.account', { agent: 'nobody.agent' })).rejects.toThrow('nobody');
  const project = new Remote(running.url, running.core.admit({ kind: 'project', folder: home }));
  await expect(project.call('agents.account', { agent: 'claude.agent' })).rejects.toThrow('owner');
  // Whether, and not who.
  const trusted = new Remote(running.url, running.core.admit({ kind: 'project', folder: home, answers: true }));
  expect(Object.keys(await trusted.call('agents.account', { agent: 'claude.agent' }))).toEqual(['signedIn']);
});

test('a key of the computer counts only where the login of the computer does', async () => {
  Object.assign(process.env, { ANTHROPIC_API_KEY: 'very-secret', CODEX_API_KEY: 'very-secret' });
  expect(await account('claude')).toEqual({ signedIn: true, name: 'ANTHROPIC_API_KEY' });
  expect(await account('codex')).toEqual({ signedIn: true, name: 'CODEX_API_KEY' });
  expect(await account('claude', work)).toEqual({ signedIn: false });
  expect(await account('codex', work)).toEqual({ signedIn: false });
});

test('what cannot be found out is unknown, and not signed out', async () => {
  process.env.FAKE_OLD = 'yes';
  expect(await account('claude')).toBeNull();
  expect(await account('codex')).toBeNull();
  expect(await account('antigravity')).toEqual({ signedIn: false });
  process.env.FAKE_AGY = '0';
  expect(await account('antigravity')).toEqual({ signedIn: true });
  process.env.FAKE_AGY = '2';
  expect(await account('antigravity')).toBeNull();
  expect(await owner.call('agents.account', { agent: 'base.custom' })).toBeNull();
});

test('signing in from the page of features, in the login of the profile', async () => {
  const { page, problems } = await open();
  const claude = row(page, 'claude');
  for (const id of ['claude', 'codex', 'antigravity']) await line(page, id).getByText('Not signed in').waitFor();
  for (const id of ['claude', 'codex']) await unfold(page, id);
  await claude.getByText('Nobody is signed in').waitFor();
  await row(page, 'codex').getByText('Nobody is signed in').waitFor();
  await shot(page, 'signed-out');
  await claude.getByRole('button', { name: 'Sign in' }).click();
  // The command is typed and runs; the terminal has the keyboard.
  await page.getByRole('tab', { name: 'claude auth login' }).waitFor();
  await page.locator('.xterm-rows').getByText('Who are you?').waitFor();
  await shot(page, 'signing-in');
  await page.keyboard.type('ann@work.example');
  await page.keyboard.press('Enter');
  await claude.getByText('Signed in: ann@work.example · max').waitFor();
  await line(page, 'claude').getByText('with your own login · ann@work.example · max').waitFor();
  expect(readFileSync(loginOf('claude'), 'utf8')).toBe('ann@work.example');
  await shot(page, 'signed-in');
  // Another profile, another login.
  const pick = async (name: string) => {
    await page.getByRole('button', { name: 'Close the settings' }).click();
    await pickProfile(page, name);
    await openSettings(page, 'Features');
    await unfold(page, 'claude');
  };
  await pick('Personal');
  await claude.getByText('Nobody is signed in').waitFor();
  await pick('Work');
  await claude.getByText('Signed in: ann@work.example').waitFor();
  // Somebody has signed out elsewhere: opening the row looks again. So does another login.
  drop(loginOf('claude'));
  await unfold(page, 'claude');
  await unfold(page, 'claude');
  await claude.getByText('Nobody is signed in').waitFor();
  await owner.call('settings.set', { feature: 'claude', name: 'login', value: 'folder' }, work);
  await claude.getByText('Not known whether somebody is signed in').waitFor();
  await claude.getByRole('button', { name: 'Sign in' }).click();
  await claude.getByRole('alert').getByText('The folder of the login is not chosen yet').waitFor();
  expect(problems.filter((p) => !p.includes('500'))).toEqual([]);
}, 40_000);

test('without the terminal, the command can be copied', async () => {
  await owner.call('features.set', { id: 'terminal', on: false });
  const { page, problems } = await open();
  const claude = row(page, 'claude');
  await unfold(page, 'claude');
  await claude.getByText('claude auth login').waitFor();
  expect(await page.getByRole('button', { name: 'Sign in' }).count()).toBe(0);
  await claude.getByRole('button', { name: 'Copy' }).click();
  await claude.getByRole('button', { name: 'Copied' }).waitFor();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('claude auth login');
  await shot(page, 'copy');
  await owner.call('features.set', { id: 'terminal', on: true });
  await claude.getByRole('button', { name: 'Sign in' }).waitFor();
  expect(problems).toEqual([]);
}, 20_000);

test('the page knows no agent by name: one of the user works in the same way', async () => {
  const marker = path.join(home, 'signed-in');
  const agent = (kind: string) => ({ 'core.ts': `import { AgentKind, askProgram, feature } from '@vibeness/sdk'; export default feature((v) => v.add(AgentKind, { title: 'Mine', ${kind} }, { name: 'agent' }));` });
  const user = path.join(home, 'user-features');
  writeFeature(user, 'mine', agent(`command: () => ({ command: 'true', args: [] }), signIn: 'touch ${marker}', account: async () => ({ signedIn: (await askProgram('test', ['-f', '${marker}'])).code === 0 })`));
  writeFeature(user, 'absent', agent(`command: () => ({ missing: 'Install it first' }), signIn: 'absent login'`));
  writeFeature(user, 'silent', agent(`command: () => ({ command: 'true', args: [] })`));
  writeFeature(user, 'unasked', agent(`command: () => ({ command: 'true', args: [] }), signIn: 'unasked login'`));
  for (const id of ['mine', 'absent', 'silent', 'unasked']) await accept(owner, id);
  const { page, problems } = await open();
  await line(page, 'mine').getByText('Not signed in').waitFor();
  for (const id of ['mine', 'absent', 'silent', 'unasked']) await unfold(page, id);
  await row(page, 'mine').getByText('Nobody is signed in').waitFor();
  await row(page, 'unasked').getByText('Not known whether somebody is signed in').waitFor();
  await page.locator('[data-feature=absent]').getByText('Install it first').waitFor();
  expect(await row(page, 'absent').count() + await row(page, 'silent').count()).toBe(0);
  await row(page, 'mine').getByRole('button', { name: 'Sign in' }).click();
  await row(page, 'mine').getByText('Signed in', { exact: true }).waitFor();
  await until('the file', () => existsSync(marker));
  expect(problems).toEqual([]);
}, 30_000);
