import { expect, test } from '../fixtures';

test('opens saved chats', async ({ app }) => {
  await app.thread('Explain the cart').click();
  await expect(app.replies.last()).toContainText('It sums the item prices.');
  await app.thread('Fix checkout total').click();
  await expect(app.replies.last()).toContainText('needs tests');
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

test.describe('with a heavy history', () => {
  test.use({ scenario: 'busy' });

  test('opens a chat with 300 turns', async ({ app }) => {
    await app.thread('Very long refactoring').click();
    await expect(app.replies.last()).toContainText('Step 300 is done.', { timeout: 15_000 });
  });
});
