import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test';
import { askContext } from '../features/claude/ask.ts';
import { guess } from '../features/composer/context.tsx';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { chatOf, startCore, accept, drop, PLAIN_SHELL, Remote, temp, until, writeFeature, openSettings, pickProfile, newLogin } from './help.ts';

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
const row = (page: Page, id: string) => page.locator(`[data-feature=${id}]`).getByRole('group', { name: 'Login', exact: true });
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
  // A folder that the user has chosen.
  await newLogin(owner, 'claude', { profile: work, folder: home });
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

test('each agent says in its own way what is left of the plan, and draws it', async () => {
  process.env.FAKE_AGY = '0';
  writeFileSync(loginOf('claude'), 'ann@work.example');
  writeFileSync(loginOf('codex'), 'ChatGPT');
  const chats = Object.fromEntries(await Promise.all(['claude', 'codex', 'antigravity'].map(async (id) => [id, await owner.call<string>('chats.create', { folder: home, title: `Of ${id}`, agent: `${id}.agent` }, work)])));
  expect(await owner.call('claude.usage', { chat: chats.claude })).toEqual({
    plan: 'max', session: { used: 88, resetsAt: '2099-01-01T10:00:00+00:00' }, week: { used: 11, resetsAt: '2099-01-05T03:00:00+00:00' },
    models: [{ name: 'Fable', used: 0, resetsAt: null }], extra: { used: 12.5, most: 50, currency: 'USD' },
  });
  // Nobody is signed in there.
  const other = await owner.call<string>('chats.create', { folder: home, title: 'x', agent: 'claude.agent' });
  expect(await owner.call('claude.usage', { chat: other })).toBeNull();
  const trusted = new Remote(running.url, running.core.admit({ kind: 'project', folder: home, answers: true }));
  for (const id of Object.keys(chats)) await expect(trusted.call(`${id}.usage`, { chat: chats[id] })).rejects.toThrow();

  const { page, problems } = await open();
  await page.keyboard.press('Escape');
  /** The bars have a letter in them that nobody sees. */
  const wordsIn = async (name: string) => (await page.getByRole('region', { name }).innerText()).replace(/^x$/gm, '');
  const look = async (id: string) => {
    await page.getByRole('button', { name: `idle Of ${id}`, exact: true }).click();
    await page.getByRole('button', { name: 'Context usage' }).click();
  };
  await look('claude');
  // Beside the context without a click, as there is little left.
  await page.getByText('12% left', { exact: true }).waitFor();
  const claude = page.getByRole('region', { name: 'Claude plan' });
  await claude.getByText('Extra usage: $12.50 of $50.00').waitFor();
  expect(await wordsIn('Claude plan')).toMatch(/Claude Max, left\s+Session \(5 hours\)\s+12%\s+Resets .+\s+Week, all models\s+89%/);
  await shot(page, 'usage-claude');
  await look('codex');
  expect(await wordsIn('Codex plan')).toMatch(/Codex Plus, left\s+5 hours\s+70%\s+Resets .+\s+Week\s+100%\s*$/);
  await shot(page, 'usage-codex');
  await look('antigravity');
  expect(await wordsIn('Gemini Models')).toMatch(/Week\s+49%\s+Resets .+\s+5 hours\s+100%\s*$/);
  await shot(page, 'usage-antigravity');
  expect(await page.getByText('% left').count()).toBe(0);
  expect(problems).toEqual([]);
});

test('what fills the context: as Claude Code says it, or else as far as the chat shows it', async () => {
  expect(await askContext({}, home, 'one-session')).toEqual([
    { name: 'Messages', tokens: 9000, inside: [{ name: 'Bash, what came back', tokens: 8000 }, { name: 'Answers', tokens: 400 }, { name: 'Your messages', tokens: 100 }] },
    { name: 'System prompt', tokens: 3000, inside: [] },
  ]);
  const said = (role: 'user' | 'agent', ...parts: any[]) => ({ role, parts }) as any;
  const messages = [said('user', { type: 'text', text: 'x'.repeat(400) }), said('agent', { type: 'tool', kind: 'read', input: 'y'.repeat(40), output: 'y'.repeat(1160) }, { type: 'text', text: 'z'.repeat(200) })];
  expect(guess({ messages, usage: { used: 1000, size: 2000 } })).toEqual([{ name: 'Instructions, tools and the rest', tokens: 550 }, { name: 'Files that were read', tokens: 300 }, { name: 'Your messages', tokens: 100 }, { name: 'Answers', tokens: 50 }]);
  // It goes on from a summary.
  expect(guess({ messages, usage: { used: 45, size: 2000 } }).map((p) => p.tokens)).toEqual([30, 10, 5]);
  expect(guess({ messages, usage: null })).toEqual([]);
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
  const client = await owner.call<string>('base.logins.add', { feature: 'claude', name: 'Client' });
  await owner.call('agents.account', { agent: 'claude.agent', login: client }, work);
  writeFileSync(path.join(home, 'data/logins', client, 'login'), 'ann@client.example');
  await page.locator('[data-feature=claude]').getByRole('group', { name: 'Login of this profile' }).getByRole('combobox').click();
  await page.getByRole('option', { name: 'Client' }).click();
  await claude.getByText('Signed in: ann@client.example').waitFor();
  expect(problems.filter((p) => !p.includes('500'))).toEqual([]);
}, 40_000);

test('the logins of a profile: one more, signing in to it, sharing, and which one new chats have', async () => {
  const { page, problems } = await open();
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'Profiles' }).click();
  const claude = page.getByRole('group', { name: 'Logins of Claude Code' });
  const login = (name: string) => claude.getByRole('listitem', { name: `Claude Code: ${name}` });
  await login('Work').getByText('Not signed in').waitFor();
  await claude.getByRole('button', { name: 'Add a login for Claude Code' }).click();
  await page.getByRole('menuitem', { name: 'New login…' }).click();
  await claude.getByRole('textbox', { name: 'Name' }).fill('Client');
  await claude.getByRole('button', { name: 'Add', exact: true }).click();
  // The terminal has this login, and not the main one.
  await login('Client').getByRole('button', { name: 'Sign in' }).click();
  await page.locator('.xterm-rows').getByText('Who are you?').waitFor();
  await page.keyboard.type('ann@client.example');
  await page.keyboard.press('Enter');
  await login('Client').getByText('ann@client.example · max').waitFor();
  await login('Work').getByText('Not signed in').waitFor();
  const uses = async () => (await owner.states())['base.logins'].uses[work].claude;
  const { all } = await uses();
  expect(all).toHaveLength(2);
  await login('Client').getByRole('radio').click();
  await until('the main one', async () => (await uses()).main === all[1]);
  await shot(page, 'logins');
  // That of the computer is shared by whoever takes it.
  await claude.getByRole('button', { name: 'Add a login for Claude Code' }).click();
  await page.getByRole('menuitem', { name: 'This computer' }).click();
  await login('This computer').waitFor();
  await login('This computer').getByRole('button', { name: 'More about' }).click();
  expect(await login('This computer').getByRole('button', { name: 'Delete login…' }).count()).toBe(0);
  await login('This computer').getByRole('button', { name: 'Remove from this profile' }).click();
  await login('This computer').waitFor({ state: 'detached' });
  await login('Work').getByRole('button', { name: 'More about' }).click();
  await login('Work').getByRole('textbox').fill('Old work');
  await login('Work').getByRole('button', { name: 'Rename' }).click();
  await login('Old work').waitFor();
  // Beside the message, too.
  await page.getByRole('button', { name: 'Close the settings' }).click();
  const agent = page.locator('.choices').getByRole('button', { name: /^Agent/ });
  await agent.click();
  await page.getByRole('group', { name: 'Claude Code' }).getByText('Not signed in').waitFor();
  await shot(page, 'choosing');
  await page.getByRole('menuitemradio', { name: 'Old work' }).click();
  await page.locator('.choices').getByRole('button', { name: 'Agent: Claude Code, Old work' }).waitFor();
  await shot(page, 'chosen');
  // For this chat alone: the next one has the usual login again.
  await page.getByLabel('Message', { exact: true }).fill('hello');
  await page.keyboard.press('Enter');
  await page.getByRole('log').getByText('hello').waitFor();
  const [chat] = (await owner.states())['base.chats'].filter((c: any) => c.profile === work);
  expect(chatOf(home, chat.id).loginId).toBe(all[0]);
  await page.getByRole('button', { name: 'New chat' }).click();
  await page.locator('.choices').getByRole('button', { name: 'Agent: Claude Code, Client' }).waitFor();
  expect(await uses()).toMatchObject({ main: all[1] });
  await openSettings(page, 'Profiles');
  await login('Client').getByRole('button', { name: 'More about' }).click();
  await login('Client').getByRole('button', { name: 'Delete login…' }).click();
  await login('Client').getByText('This cannot be undone').waitFor();
  await shot(page, 'removing');
  await login('Client').getByRole('button', { name: 'Delete', exact: true }).click();
  await login('Client').waitFor({ state: 'detached' });
  expect(existsSync(path.join(home, 'data/logins', all[1]))).toBe(false);
  expect(problems).toEqual([]);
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
