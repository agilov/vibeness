import { expect, test, type VibenessApp } from '../fixtures';

async function setAccess(app: VibenessApp, on: boolean) {
  const { page } = app;
  await page.getByTitle(/^Switch profile/).click();
  await page.getByRole('menuitem').first().hover();
  await page.getByTitle(/^Edit /).first().dispatchEvent('click');
  const box = page.getByRole('checkbox', { name: /Let agents read the other chats/ });
  await expect(box).toBeChecked({ checked: !on });
  await box.setChecked(on);
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(box).toBeHidden();
}

async function chatWithCodex(app: VibenessApp) {
  await app.newChat();
  const option = app.page.getByRole('menu', { name: 'Select harness' }).getByRole('button', { name: /^Codex/ });
  await expect(async () => {
    if (!(await option.isVisible())) await app.page.getByTitle(/^Harness: /).click();
    await option.click({ timeout: 1_000 });
  }).toPass();
}

test('an agent finds what the user discussed with another one', async ({ app }) => {
  // Not before the user allows it.
  await chatWithCodex(app);
  await app.send('[vibeness list_chats]');
  await expect(app.replies.last()).toContainText('There is no Vibeness MCP here.');

  await setAccess(app, true);
  await chatWithCodex(app);
  await app.send('[vibeness search_chats {"query":"item prices"}]');
  await expect(app.replies.last()).toContainText('Explain the cart — Claude Code');
  await expect(app.replies.last()).toContainText('It sums the item prices.');
  // Also what is only in the history of Claude Code.
  await app.send('[vibeness search_chats {"query":"discount code"}]');
  await expect(app.replies.last()).toContainText('not in Vibeness');

  // Off again: the agent that is already running loses it, too.
  const chat = app.thread('search_chats').first();
  await setAccess(app, false);
  await chat.click();
  await app.send('[vibeness list_chats]');
  await expect(app.replies.last()).toContainText('turned off');
});

test('a deleted chat cannot be found', async ({ app }) => {
  await setAccess(app, true);
  const thread = app.thread('Explain the cart');
  await thread.hover();
  await thread.locator('.vn-thread-more-btn').click();
  await app.page.locator('.vn-thread-menu-item-danger').click();
  await app.page.locator('.vn-confirm-dialog').getByRole('button', { name: /Delete/ }).click();
  await expect(thread).toBeHidden();
  await app.newChat();
  await app.send('[vibeness search_chats {"query":"how does the cart work"}]');
  await expect(app.replies.last()).toContainText(/Nothing found|chat_record/);
  await expect(app.replies.last()).not.toContainText('Explain the cart');
});
