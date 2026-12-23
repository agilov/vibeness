import { seedClaudeCliSession } from '@vibeness/testkit';
import { expect, test, VibenessApp } from '../fixtures';

test('opens saved chats', async ({ app }) => {
  await app.thread('Explain the cart').click();
  await expect(app.replies.last()).toContainText('It sums the item prices.');
  await app.thread('Fix checkout total').click();
  await expect(app.replies.last()).toContainText('needs tests');
});

test('moves a chat to the top when the agent has finished, not before', async ({ app }) => {
  const order = () => app.threads.allInnerTexts();
  // The first chat is open already: let its agent start, too.
  await app.page.waitForTimeout(1_000);
  const before = await order();
  expect(before).toEqual(['Fix checkout total', 'Explain the cart']);
  await app.thread('Explain the cart').click();
  await expect(app.replies.last()).toContainText('It sums the item prices.');
  // Meanwhile the agent of the chat starts; that is not news.
  await expect(app.page.getByTitle(/^Model: Gemini/)).toBeVisible();
  await app.page.waitForTimeout(800);
  expect(await order()).toEqual(before);

  await app.send('[slow]');
  await expect(app.replies.last()).toContainText('Slow');
  expect(await order()).toEqual(before);
  await app.page.getByRole('button', { name: /Stop/ }).click();
  await expect.poll(order).toEqual([...before].reverse());
});

test('moves a chat to the top when the agent asks for permission', async ({ app }) => {
  await app.page.waitForTimeout(1_000);
  await app.thread('Explain the cart').click();
  await expect(app.replies.last()).toContainText('It sums the item prices.');
  await app.page.getByTitle(/^Permission mode/).click();
  await app.page.getByRole('menu').getByRole('button', { name: /^Default/ }).click();
  await app.send('[permission]');
  await expect(app.permission).toBeVisible();
  await expect.poll(() => app.threads.first().innerText()).toContain('Explain the cart');
});

test('marks the harness of each chat once there are several', async ({ app }) => {
  await expect(app.thread('Fix checkout total')).not.toHaveAttribute('data-harness');
  await app.newChat();
  await app.page.getByTitle(/^Harness: /).click();
  await app.page.getByRole('menu', { name: 'Select harness' }).getByRole('button', { name: /^Codex/ }).click();
  await app.send('Hello, Codex');
  await expect(app.thread('Hello, Codex')).toHaveAttribute('data-harness', 'codex');
  await expect(app.thread('Fix checkout total')).toHaveAttribute('data-harness', 'claude');
  await expect(app.page.getByTitle('Hello, Codex · Codex')).toBeVisible();
});

test('deletes a chat after confirmation', async ({ app }) => {
  const thread = app.thread('Explain the cart');
  await thread.hover();
  await thread.locator('.vn-thread-more-btn').click();
  await app.page.locator('.vn-thread-menu-item-danger').click();
  await app.page.locator('.vn-confirm-dialog').getByRole('button', { name: /Delete/ }).click();
  await expect(thread).toBeHidden();
  await expect(app.thread('Fix checkout total')).toBeVisible();
});

test('imports a session from the terminal', async ({ app }) => {
  await app.customize('Import Sessions');
  const session = app.page.locator('.vn-import-card', { hasText: 'Add a discount code field' });
  await session.locator('.vn-import-row').click();
  await app.page.locator('.vn-import-bar-btn-primary').click();
  await expect(app.thread('Add a discount code field')).toBeVisible();
});

test.describe('with the settings of an older version', () => {
  test('takes new terminal sessions only after the user turns that on', async ({ world, launch, page }) => {
    // Older versions saved this without asking.
    world.writeHomeFile(
      '.vibeness/profiles/default/cli-sync.json',
      JSON.stringify({ autoImportNew: true, autoImportSince: Date.now() - 3_600_000, dismissedSessionIds: [] }),
    );
    seedClaudeCliSession(world, 'Started in the terminal', 'Done.', 1);
    const core = await launch();
    const app = new VibenessApp(page);
    await app.open(core.url);
    const discover = () => core.api('/cli-sessions');
    await discover();
    await expect(app.thread('Fix checkout total')).toBeVisible();
    await expect(app.thread('Started in the terminal')).toHaveCount(0);

    await app.customize('Import Sessions');
    const autoSync = page.getByRole('switch', { name: 'Auto-sync new CLI and Desktop sessions' });
    await expect(autoSync).not.toBeChecked();
    await autoSync.click();
    await expect(autoSync).toBeChecked();
    await expect.poll(async () => (await core.api<{ settings: { autoImportNew: boolean } }>('/cli-sessions')).settings.autoImportNew).toBe(true);
    seedClaudeCliSession(world, 'Another one from the terminal', 'Done.', 0);
    await discover();
    await expect(app.thread('Another one from the terminal')).toBeVisible();
    await expect(app.thread('Started in the terminal')).toHaveCount(0);
  });
});

test.describe('with a heavy history', () => {
  test.use({ scenario: 'busy' });

  test('opens a chat with 300 turns', async ({ app }) => {
    await app.thread('Very long refactoring').click();
    await expect(app.replies.last()).toContainText('Step 300 is done.', { timeout: 15_000 });
  });
});
