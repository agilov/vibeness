import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { World } from '@vibeness/testkit';
import { expect, test, type VibenessApp } from '../fixtures';

const read = (world: World, file: string) => readFileSync(path.join(world.workspace, file), 'utf8');
const git = (world: World, ...args: string[]) => world.git(world.workspace, ...args).trim();
const tool = (name: string, args: object) => `[vibeness ${name} ${JSON.stringify(args)}]`;

const openTasks = (app: VibenessApp) => app.page.getByRole('button', { name: /^Tasks/ }).click();
const row = (app: VibenessApp, title: string) => app.page.locator('.vn-task').filter({ hasText: title });

async function addTask(app: VibenessApp, title: string, brief: string, scope = '') {
  const { page } = app;
  await page.getByRole('button', { name: 'New task' }).click();
  await page.getByLabel(/^Title/).fill(title);
  await page.getByLabel('What to do').fill(brief);
  await page.getByLabel('May change').fill(scope);
  await page.getByRole('button', { name: 'Add task' }).click();
  await expect(row(app, title)).toBeVisible();
}

test.beforeEach(({ world }) => {
  world.writeWorkspaceFile('src/cart.ts', 'export const total = 1;\n');
  world.commitWorkspace();
});

test('an agent proposes a task, another one does it, the user merges it', async ({ app, world }) => {
  const { page } = app;
  const brief = `[write src/cart.ts export const total = 2;] ${tool('report_result', { summary: 'The total is right now.' })}`;
  await app.newChat();
  // The marker of the fake agent ends at the last bracket, so the brief goes in without its own.
  await app.send(tool('propose_task', { title: 'Fix the total', brief: 'later', scope: ['src'], harness: 'claude' }));
  await expect(app.replies.last()).toContainText('Proposed as t1');

  await openTasks(app);
  await expect(page.getByRole('region', { name: 'Not started' })).toContainText('Proposed by an agent');
  await row(app, 'Fix the total').getByRole('button').first().click();
  await page.getByLabel('What to do').fill(brief);
  await page.getByRole('button', { name: 'Start' }).click();

  // The chat opens by itself and leads back to the result.
  await expect(app.replies.last()).toContainText('The user will look at your changes');
  expect(read(world, 'src/cart.ts')).toContain('total = 1');
  await expect(page.locator('.vn-tasks-count')).toHaveText('1');
  await page.getByRole('button', { name: 'Review changes' }).click();
  await expect(page.getByRole('region', { name: 'Waiting for you' })).toContainText('The total is right now.');
  await page.getByRole('button', { name: /src\/cart\.ts/ }).click();
  await expect(page.locator('.vn-task-diff')).toContainText('-export const total = 1;');

  await page.getByRole('button', { name: 'Merge into main' }).click();
  await expect(page.getByRole('button', { name: 'Closed (1)' })).toBeVisible();
  await expect(page.locator('.vn-tasks-count')).toBeHidden();
  expect(read(world, 'src/cart.ts')).toContain('total = 2');
  expect(git(world, 'log', '-1', '--format=%s')).toBe('Fix the total');
  expect(git(world, 'worktree', 'list').split('\n')).toHaveLength(1);

  // The chat stays, to read.
  await app.threads.filter({ has: page.getByText('Fix the total', { exact: true }) }).click();
  await expect(app.replies.last()).toContainText('The user will look at your changes');
  await expect(app.error).toBeHidden();
  await app.send('And now?');
  await expect(app.page.getByText(/can only be read/).first()).toBeVisible();
  // New chats are back in the project.
  await app.newChat();
  await app.send('hello');
  await expect(app.replies.last()).toBeVisible();
  await expect(app.page.getByText(/can only be read/)).toBeHidden();
});

test('warns about the same files and lets the agent resolve a conflict', async ({ app, world }) => {
  const { page } = app;
  await openTasks(app);
  await addTask(app, 'First', '[write src/cart.ts export const total = 2;]', 'src/cart.ts');
  await addTask(app, 'Second', '[write docs/a.md # A]', 'src');
  await expect(page.getByText('Works on the same files')).toBeHidden();
  await row(app, 'First').getByRole('button').first().click();
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('button', { name: 'Review changes' })).toBeVisible();

  await openTasks(app);
  await expect(page.getByText('has not said what it did')).toBeVisible();
  await row(app, 'Second').getByRole('button').first().click();
  await expect(page.getByText('Works on the same files as “First”')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start anyway' })).toBeVisible();

  world.writeWorkspaceFile('src/cart.ts', 'export const total = 3;\n');
  await row(app, 'First').getByRole('button').first().click();
  await expect(page.getByText('You have uncommitted changes in the same files: src/cart.ts')).toBeVisible();
  world.commitWorkspace('mine');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('main has changed the same places since: src/cart.ts')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Merge into/ })).toBeHidden();
  await page.getByRole('button', { name: 'Let the agent resolve it' }).click();
  await expect(row(app, 'First')).toContainText('Stopped without a result');
  await page.getByRole('button', { name: 'Open chat' }).click();
  await expect(page.getByText('these files have conflict marks now').first()).toBeVisible();
  await app.send('[write src/cart.ts export const total = 5;]');
  await page.getByRole('button', { name: 'Review changes' }).click();
  await page.getByRole('button', { name: 'Merge into main' }).click();
  await expect(page.getByRole('button', { name: 'Closed (1)' })).toBeVisible();
  expect(read(world, 'src/cart.ts')).toBe('export const total = 5;\n');
});

test('a task survives a restart, and can be dropped without a trace in the project', async ({ app, world, core, launch }) => {
  const { page } = app;
  await openTasks(app);
  await addTask(app, 'An idea', '[write idea.md keep me]', 'src');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('button', { name: 'Review changes' })).toBeVisible();
  await core.stop();
  await app.open((await launch()).url);
  await openTasks(app);
  await expect(page.getByRole('region', { name: 'Waiting for you' })).toContainText('An idea');
  await expect(page.getByText('outside its scope')).toBeVisible();
  await page.getByRole('button', { name: 'Drop' }).click();
  await page.getByRole('button', { name: 'Drop', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Closed (1)' })).toBeVisible();
  expect(existsSync(path.join(world.workspace, 'idea.md'))).toBe(false);
  expect(git(world, 'status', '--porcelain')).toBe('');
  expect(git(world, 'show', 'refs/vibeness/t1-an-idea:idea.md')).toBe('keep me');
});

test('says why a task cannot be made', async ({ app }) => {
  const { page } = app;
  await openTasks(app);
  await page.getByRole('button', { name: 'New task' }).click();
  await page.getByLabel(/^Title/).fill('Too far');
  await page.getByLabel('What to do').fill('x');
  await page.getByLabel('May change').fill('../other');
  await page.getByRole('button', { name: 'Add task' }).click();
  await expect(page.getByRole('alert')).toContainText('outside the repository');
});
