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

test('imports a chat from the terminal', async ({ app, world }) => {
  for (let i = 1; i <= 12; i++) seedClaudeCliSession(world, `Older work ${i}`, `Finished part ${i}.`, i + 24);
  await app.customize('Import chats');
  const rows = app.page.locator('.vn-import-row');
  await expect(rows).toHaveCount(10);

  // By what was said in it, not only by its title.
  const search = app.page.getByRole('searchbox', { name: 'Search chats' });
  await search.fill('finished part 12');
  await expect(rows.first()).toContainText('Older work 12');
  await expect(rows.first()).toContainText('Finished part 12.');
  await search.fill('zebra');
  await expect(app.page.getByText('Nothing found for “zebra”.')).toBeVisible();
  await search.fill('');
  await expect(rows).toHaveCount(10);

  await search.fill('discount code');
  await rows.filter({ hasText: 'Add a discount code field' }).click();
  await expect(app.thread('Add a discount code field')).toBeVisible();
  await expect(app.replies.last()).toBeVisible();

  // Here already: found, but not offered again.
  await app.customize('Import chats');
  await expect(rows).toHaveCount(10);
  await expect(rows.filter({ hasText: 'Add a discount code field' })).toHaveCount(0);
  await search.fill('discount code');
  await expect(rows.filter({ hasText: 'Add a discount code field' })).toContainText('In sidebar');
});

test.describe('with the settings of an older version', () => {
  test('never takes sessions from the terminal by itself', async ({ world, launch, page }) => {
    world.writeHomeFile(
      '.vibeness/profiles/default/cli-sync.json',
      JSON.stringify({ autoImportNew: true, autoImportChosen: true, autoImportSince: Date.now() - 3_600_000, dismissedSessionIds: [] }),
    );
    seedClaudeCliSession(world, 'Started in the terminal', 'Done.', 0);
    const core = await launch();
    const app = new VibenessApp(page);
    await app.open(core.url);
    await core.api('/cli-sessions/sync', { body: {} });
    await expect(app.thread('Fix checkout total')).toBeVisible();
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
