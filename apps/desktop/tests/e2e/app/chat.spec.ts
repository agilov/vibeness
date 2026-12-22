import { expect, test } from '../fixtures';

test('streams a reply and shows the chat in the sidebar', async ({ app }) => {
  await app.newChat();
  await app.send('Hello from the fake world');
  await expect(app.replies.last()).toContainText('Hello from the fake world');
  await expect(app.thread('Hello from the fake world')).toBeVisible();
});

test('renders Markdown, reasoning and file edits', async ({ app }) => {
  await app.newChat();
  await app.send('[markdown]');
  await expect(app.replies.last().getByRole('table')).toContainText('src/cart.ts');
  await expect(app.replies.last().getByRole('listitem')).toHaveCount(2);

  await app.send('[thinking]');
  await expect(app.replies.last()).toContainText('Answer after thinking.');

  await app.send('[edit]');
  await expect(app.replies.last()).toContainText('File edited.');
});

for (const [button, outcome] of [
  ['Allow once', 'selected:allow_once'],
  ['Deny', 'selected:reject_once'],
]) {
  test(`passes the permission answer "${button}" to the agent`, async ({ app }) => {
    await app.newChat();
    // The default "Auto" mode answers by itself; ask the user instead.
    await app.page.getByTitle(/^Permission mode/).click();
    await app.page.getByRole('menu').getByRole('button', { name: /^Default/ }).click();
    await app.send('[permission]');
    await expect(app.permission).toContainText('echo vibeness');
    await app.permission.getByRole('button', { name: button }).click();
    await expect(app.replies.last()).toContainText(outcome);
    await expect(app.permission).toBeHidden();
  });
}

test('stops a running answer', async ({ app }) => {
  await app.newChat();
  await app.send('[slow]');
  await expect(app.replies.last()).toContainText('Slow');
  await app.page.getByRole('button', { name: /Stop/ }).click();
  await expect(app.page.getByRole('button', { name: /Stop/ })).toBeHidden();
  await expect(app.replies.last()).not.toContainText('Done!');
});

test('survives a crash of the agent', async ({ app }) => {
  await app.newChat();
  await app.send('[crash]');
  await expect(app.error).toContainText('Fake agent crashed on request');
  await app.send('Are you back?');
  await expect(app.replies.last()).toContainText('Are you back?');
});

test('explains why the agent does not start', async ({ app, world }) => {
  world.updateSettings({ agentStartError: 'License expired' });
  await app.newChat();
  await app.send('Hello?');
  await expect(app.error).toContainText('License expired');
});

test('restores chats after the core restarts', async ({ app, core, launch }) => {
  await app.newChat();
  await app.send('Remember me');
  await expect(app.replies.last()).toContainText('Remember me');
  // Chats are saved with a short delay.
  await app.page.waitForTimeout(600);
  await core.stop();

  await app.open((await launch()).url);
  await app.thread('Remember me').click();
  await expect(app.replies.last()).toContainText('Remember me');
});
