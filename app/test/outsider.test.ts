/** Three features as somebody would publish them who knows only what is public. */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { accept, chatOf, DESKTOP, drop, git, infoOf, openPanel, openSettings, repository, startCore, temp, textOf, until } from './help.ts';

const OUTSIDER = path.join(import.meta.dir, 'outsider');
const IDS = ['octocat--budget', 'octocat--git-status', 'octocat--templates'];
const SHOTS = path.join(import.meta.dir, '../dist/outsider');
let folder: string;
let home: string;
let project: string;
let browser: Browser;
let page: Page;
let running: Awaited<ReturnType<typeof startCore>>;
const problems: string[] = [];
const shot = (name: string) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
const field = () => page.getByLabel('Message', { exact: true });

beforeAll(async () => {
  mkdirSync(SHOTS, { recursive: true });
  folder = temp();
  home = path.join(folder, 'home');
  project = repository(path.join(folder, 'project'), { 'README.md': 'hello\n', 'src/a.ts': 'const a = 1;\n' });
  expect(readdirSync(OUTSIDER).sort()).toEqual(IDS);
  cpSync(OUTSIDER, path.join(home, 'user-features'), { recursive: true });
  const release = await buildRelease(path.join(folder, 'r'), '1.0.0');
  running = await startCore({ release, home, version: '1.0.0', product: DESKTOP });
  for (const id of IDS) await accept(running.owner, id);
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1300, height: 860 } });
  page.setDefaultTimeout(4_000);
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('500 (Internal') && problems.push(m.text()));
}, 40_000);
afterAll(async () => {
  await browser?.close();
  await running?.stop();
  drop(folder);
});

test('they are on, and use only what is public', async () => {
  for (const id of IDS) expect(await infoOf(running.owner, id)).toMatchObject({ id, on: true, needs: null, error: null, internal: false, fragile: false });
});

let chat: string;
test('git status: panel, sign, refreshed while the agent works, tool, commit', async () => {
  chat = await running.owner.call<string>('chats.create', { folder: project, title: 'Work' });
  await running.say('hello', chat);
  await page.goto(`${running.url}/#owner`);
  await page.getByRole('button', { name: /Work/ }).first().click();
  await page.getByRole('button', { name: 'Git: main, 0 changed' }).waitFor();
  writeFileSync(path.join(project, 'src/a.ts'), 'const a = 2;\n');
  await openPanel(page, 'Git status');
  const panel = page.getByRole('region', { name: 'Git status' });
  // The agent writes a file and goes on.
  await running.owner.call('chats.send', { chat, text: `write ${project}/new.txt hi there` });
  await panel.getByText('new.txt').waitFor();
  await page.getByRole('button', { name: 'Git: main, 2 changed' }).waitFor();
  await panel.getByRole('button', { name: /a\.ts/ }).click();
  await panel.getByText('+const a = 2;').waitFor();
  await panel.getByRole('button', { name: /new\.txt/ }).click();
  await panel.getByText('+hi there').waitFor();
  await shot('git-panel');
  expect((await running.say('tool octocat--git-status_status', chat)).answer).toContain('- src/a.ts (changed)');
  await panel.getByRole('button', { name: 'Ask the agent to commit' }).click();
  await until('the message', () => chatOf(home, chat).messages.some((m) => m.role === 'user' && m.parts.some((p) => p.type === 'text' && p.text.startsWith('Commit the changes'))));
  git(project, 'add', '-A');
  git(project, 'commit', '-q', '-m', 'second');
  await panel.getByText('Nothing has changed.').waitFor({ timeout: 7_000 });
}, 30_000);

test('templates: page, plus menu, slash, search, import and export', async () => {
  await openSettings(page, 'Templates');
  await page.getByRole('button', { name: 'New template' }).click();
  await page.getByLabel('Name').fill('Release notes');
  await page.getByLabel('Text').fill('Write the notes for {{version}} in {{language}}');
  await page.getByText('To fill in: version, language').waitFor();
  await shot('templates-page');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByText('/release-notes', { exact: true }).waitFor();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export' }).click()]);
  const exported = readFileSync((await download.path())!, 'utf8');
  expect(JSON.parse(exported).templates).toHaveLength(3);
  await page.locator('.desk-page input[type=file]').setInputFiles({ name: 't.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify([{ name: 'Explain', text: 'Explain it briefly' }, { name: 'Greet', text: 'Good morning' }])) });
  await page.getByText('2 imported').waitFor();
  await page.locator('.desk-page input[type=file]').setInputFiles({ name: 't.json', mimeType: 'application/json', buffer: Buffer.from('{') });
  await page.getByText('This is not a JSON file').waitFor();

  // With the search.
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('combobox', { name: 'Search' }).fill('morning');
  await page.getByRole('option', { name: /Good morning/ }).waitFor();
  await shot('templates-search-dead');
  await page.getByRole('combobox', { name: 'Search' }).fill('greet');
  await page.getByRole('option', { name: /Insert template: Greet/ }).click();
  await until('the field', async () => (await field().innerText()).includes('Good morning'));
  await shot('templates-inserted');
  await field().fill('');

  // With the plus menu.
  await page.getByRole('button', { name: 'Add to the message' }).click();
  await shot('templates-plus');
  await page.getByRole('menuitem', { name: 'Insert a template' }).click();
  await shot('templates-choose');
  await page.getByRole('group', { name: 'Templates' }).getByRole('button', { name: 'Release notes' }).click();
  const form = page.getByRole('form', { name: 'Release notes' });
  await form.getByLabel('version').fill('2.0');
  await form.getByLabel('language').fill('Serbian');
  await shot('templates-fill');
  await form.getByLabel('language').press('Enter');
  await until('the field', async () => (await field().innerText()).includes('Write the notes for 2.0 in Serbian'));
  await shot('templates-filled');
  await field().fill('');

  // With a slash.
  await field().click();
  await page.keyboard.type('/');
  await page.waitForTimeout(150);
  await shot('templates-slash-all');
  await page.keyboard.type('gre');
  await page.waitForTimeout(150);
  await shot('templates-slash');
  await page.waitForTimeout(500);
  await shot('templates-slash-later');
  await page.keyboard.press('Enter');
  await until('the field', async () => (await field().innerText()).includes('Good morning'));
  await field().fill('');
  await until('it is empty', async () => (await field().innerText()).trim() === '');

  // Without waiting for that.
  await running.say('/greet you', chat);
  expect(JSON.stringify(chatOf(home, chat).messages)).toContain('Good morning');
}, 40_000);

test('budget: settings, mark, banner, tool and its look', async () => {
  await openSettings(page, 'Features');
  const row = page.locator('[data-feature=octocat--budget]');
  await row.getByRole('button', { name: 'Budget' }).click();
  await row.scrollIntoViewIfNeeded();
  await shot('budget-settings');
  await running.owner.call('settings.set', { feature: 'octocat--budget', name: 'chat_messages', value: '3' });
  await running.owner.call('settings.set', { feature: 'octocat--budget', name: 'day_tokens', value: '1 000' });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /Back|Close|Chats/ }).first().click().catch(() => {});
  await page.getByRole('button', { name: /Work/ }).first().click();
  const banner = page.getByRole('status', { name: 'Budget' });
  await banner.getByText(/your limit is 3/).waitFor();
  await page.getByRole('img', { name: /of 3 messages/ }).waitFor();
  const { answer } = await running.say('tool octocat--budget_spent', chat);
  expect(JSON.parse(answer).limits).toEqual({ chatMessages: 3, dayTokens: 1000 });
  await page.locator('article').last().getByText('Used 1 tool').click();
  await shot('budget-tool-row');
  await page.locator('article').last().getByText('octocat--budget_spent').click();
  await page.getByText('of 1.0k').waitFor();
  await page.waitForTimeout(300);
  await shot('budget-chat');
  await banner.getByRole('button', { name: 'Hide' }).click();
  await banner.waitFor({ state: 'detached' });
}, 30_000);

test('nothing went wrong in the window', () => expect(problems).toEqual([]));
