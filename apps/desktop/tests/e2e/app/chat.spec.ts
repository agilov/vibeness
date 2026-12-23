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

test('queues what is written while the agent works', async ({ app }) => {
  const { page } = app;
  const queue = page.getByRole('list', { name: 'Queued messages' });
  const users = page.locator('.dt-msg-user');
  await app.newChat();
  await app.send('[slow]');
  await expect(app.replies.last()).toContainText('Slow');
  await app.send('Second');
  await app.send('Third');
  await app.send('Never mind');
  await expect(queue.getByRole('listitem')).toHaveCount(3);
  await expect(users).toHaveCount(1);
  await queue.getByRole('listitem').nth(2).getByRole('button', { name: 'Remove from the queue' }).click();

  // One by one, in order.
  await expect(users).toHaveText(['[slow]', 'Second', 'Third'], { timeout: 20_000 });
  await expect(app.replies.last()).toContainText('Third');
  await expect(queue).toHaveCount(0);
});

test('keeps the queue after Stop until the user decides', async ({ app }) => {
  const { page } = app;
  const queue = page.getByRole('list', { name: 'Queued messages' });
  await app.newChat();
  await app.send('[slow]');
  await expect(app.replies.last()).toContainText('Slow');
  await app.send('Later');
  await expect(queue).toContainText('Later');
  await page.getByRole('button', { name: /Stop/ }).click();
  await page.waitForTimeout(500);
  await expect(queue).toContainText('Later');
  await queue.getByRole('button', { name: 'Send now' }).click();
  await expect(app.replies.last()).toContainText('Later');
  await expect(queue).toHaveCount(0);
});

test('stops the agent for an urgent message', async ({ app }) => {
  await app.newChat();
  await app.send('[slow]');
  await expect(app.replies.last()).toContainText('Slow');
  await app.composer.fill('Urgent');
  await app.composer.press('ControlOrMeta+Enter');
  await expect(app.replies.last()).toContainText('Urgent');
  await expect(app.replies.last()).not.toContainText('Slow');
  await expect(app.replies.first()).not.toContainText('Done!');
  await expect(app.page.getByRole('button', { name: /Stop/ })).toBeHidden();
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

test('keeps the text when the field grows and shrinks', async ({ app }) => {
  await app.thread('Explain the cart').click();
  const card = app.page.locator('.dt-composer-docked');
  await app.composer.click();
  const text = 'a long question about the cart '.repeat(6).trim();
  await app.page.keyboard.type(text);
  await expect(card).toHaveAttribute('data-multiline', 'true');
  await expect(app.composer).toHaveText(text);
  await app.page.keyboard.type(' and more');
  await expect(app.composer).toHaveText(`${text} and more`);
  for (let i = 0; i < 150; i++) await app.page.keyboard.press('Backspace');
  await expect(card).toHaveAttribute('data-multiline', 'false');
  await expect(app.composer).toHaveText(`${text} and more`.slice(0, -150).trim());
  await app.page.keyboard.press('Shift+Enter');
  await app.page.keyboard.type('second line');
  await expect(app.composer).toContainText('second line');
});

test('shows colours next to their code, and leaves typed text alone', async ({ app }) => {
  await app.thread('Explain the cart').click();
  await expect(app.composer).toHaveAttribute('autocorrect', 'off');
  await expect(app.composer).toHaveAttribute('spellcheck', 'false');
  await app.send('[colors]');
  const swatches = app.replies.last().locator('.color-swatch');
  await expect(swatches).toHaveCount(9);
  await expect(swatches.first()).toHaveCSS('background-image', /^linear-gradient\(rgb\(159, 29, 53\)/);
  await expect(app.replies.last().locator('.color-note', { hasText: '#123' })).toHaveCount(0);
});
