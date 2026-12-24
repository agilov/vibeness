import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { ClaudeCodeSession } from '@vibeness/testkit';
import { expect, test as base, type VibenessApp } from '../fixtures';

const test = base.extend<{ claude: ClaudeCodeSession }>({
  claude: async ({ world }, use) => {
    const session = new ClaudeCodeSession(world, 'Fix the search');
    session.start('Why is search slow?');
    session.finish('It sorts on every key press.');
    await use(session);
    session.close();
  },
});

async function connect(app: VibenessApp) {
  await app.openHarnesses();
  const toggle = app.page.getByRole('switch', { name: 'Chat with open Claude Code sessions' });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await app.page.keyboard.press('Escape');
}

const open = (app: VibenessApp) => app.page.getByRole('region', { name: 'Open in Claude Code' });
const users = (app: VibenessApp) => app.page.locator('.dt-msg-user');

test('one chat in Claude Code and in Vibeness', async ({ app, claude }) => {
  // Nothing about it until the user asks.
  await expect(app.thread('Fix checkout total')).toBeVisible();
  await expect(open(app)).toHaveCount(0);

  await connect(app);
  await open(app).getByText('Fix the search').click();
  await expect(app.replies.last()).toContainText('It sorts on every key press.');
  await expect(open(app)).toHaveCount(0);
  // Claude Code has not run a hook since, so nothing can wake it yet.
  await expect(app.page.getByRole('note')).toContainText('Send one message there');

  // Written there, seen here, while the agent works and after.
  claude.start('Then sort once.');
  await expect(users(app).last()).toContainText('Then sort once.');
  await expect(app.page.getByRole('note')).toContainText('Messages go both ways');
  claude.finish('Done, it is sorted once.');
  await expect(app.replies.last()).toContainText('Done, it is sorted once.');

  // Written here, answered there, seen here. The message is not shown twice.
  await app.send('Add a test, too');
  await expect(app.replies.last()).toContainText('Claude Code heard: Add a test, too');
  await expect(users(app).filter({ hasText: 'Add a test, too' })).toHaveCount(1);
  await app.send('And again?');
  await expect(app.replies.last()).toContainText('Claude Code heard: And again?');

  // In the middle of a turn.
  claude.start('Now the docs.');
  await expect(users(app).last()).toContainText('Now the docs.');
  await app.send('Keep them short');
  await expect(users(app).last()).toContainText('Keep them short');
  claude.finish('The docs are ready.');
  await expect(app.replies.last()).toContainText('Claude Code heard: Keep them short');
  await expect(users(app)).toHaveCount(6);
});

test('goes on in Vibeness after Claude Code is closed', async ({ app, claude }) => {
  await connect(app);
  await open(app).getByText('Fix the search').click();
  await expect(app.page.getByRole('note')).toBeVisible();
  claude.close();
  await expect(app.page.getByRole('note')).toHaveCount(0);
  await app.send('Hello from here');
  await expect(app.replies.last()).toContainText('Hello from here');
  await expect(app.replies.last()).not.toContainText('Claude Code heard');
});

test('says so when a message was not taken', async ({ app, claude }) => {
  await connect(app);
  await open(app).getByText('Fix the search').click();
  await expect(app.page.getByRole('note')).toBeVisible();
  await app.send('Lost?');
  await expect(users(app).last()).toContainText('Lost?');
  claude.close();
  await expect(app.error).toContainText('closed before it took your last message');
  await expect(users(app).filter({ hasText: 'Lost?' })).toHaveCount(0);
});

test('turning it off removes the hook and the sessions', async ({ app, claude, world }) => {
  void claude;
  await connect(app);
  const settings = path.join(world.home, '.claude/settings.json');
  expect(readFileSync(settings, 'utf8')).toContain('asyncRewake');
  await expect(open(app)).toBeVisible();
  await app.openHarnesses();
  const toggle = app.page.getByRole('switch', { name: 'Chat with open Claude Code sessions' });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await app.page.getByRole('button', { name: 'Chats', exact: true }).click();
  await expect(app.threads.first()).toBeVisible();
  await expect(open(app)).toHaveCount(0);
  expect(existsSync(settings) && readFileSync(settings, 'utf8').includes('asyncRewake')).toBe(false);
});
