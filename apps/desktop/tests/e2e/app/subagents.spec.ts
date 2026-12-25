import type { Page } from '@playwright/test';
import { expect, test, VibenessApp } from '../fixtures';

const lines = (page: Page) => page.locator('.vn-subagent-item[role=treeitem]');
const view = (page: Page) => page.locator('.vn-subagent-view');

test('subagents show below their chat, can be read, and the main agent is told', async ({ app, core, launch }) => {
  const { page } = app;
  await app.thread('Explain the cart').click();
  await expect(app.replies.last()).toContainText('It sums the item prices.');
  await app.send('[subagents 3000]');
  await expect(lines(page)).toHaveText(['1Check the price rounding', '2Read the payment docs']);
  await expect(lines(page).first()).toHaveAttribute('data-state', 'running');
  await app.composer.fill('My draft');

  // Live, with its task at the top, and without a field of its own.
  await lines(page).first().click();
  await expect(view(page).locator('.dt-msg-user')).toContainText('Look at every place where prices are rounded.');
  await expect(view(page).locator('.dt-msg-assistant')).toContainText('Reading src/cart.ts.');
  await expect(app.composer).toBeHidden();
  await expect(view(page).locator('.dt-msg-assistant')).toContainText('All prices are rounded once.', { timeout: 10_000 });
  await expect(view(page)).toContainText('Finished.');

  // Escape goes back, with the draft as it was.
  await page.keyboard.press('Escape');
  await expect(view(page)).toBeHidden();
  await expect(app.composer).toHaveText('My draft');
  await expect(app.replies.last()).toContainText('Both are done.');

  // Finished ones fold into one line.
  await expect(lines(page)).toHaveCount(0);
  await page.getByRole('button', { name: '2 finished' }).click();
  await expect(lines(page)).toHaveCount(2);
  await lines(page).nth(1).click();
  await expect(view(page)).toContainText('Failed. The docs are not reachable');
  await page.getByRole('button', { name: 'To step in, write to the main agent' }).click();
  await expect(app.composer).toHaveText('My draft Tell subagent 2 (Read the payment docs): ');
  await expect(app.composer).toBeFocused();
  await page.keyboard.type('stop');
  await expect(app.composer).toHaveText('My draft Tell subagent 2 (Read the payment docs): stop');

  // From the call in the chat, too. And all of it is there after a restart.
  await app.replies.last().getByText(/^Used 2 tools/).click();
  await app.replies.last().getByRole('button', { name: 'Open' }).first().click();
  await expect(view(page)).toContainText('Subagent 1: Check the price rounding');
  await core.stop();
  await app.open((await launch()).url);
  await app.thread('Explain the cart').click();
  await page.getByRole('button', { name: '2 finished' }).click();
  await lines(page).first().click();
  await expect(view(page)).toContainText('All prices are rounded once.');
});

test('a request of a subagent shows in both places, and one answer is enough', async ({ app }) => {
  const { page } = app;
  await app.thread('Explain the cart').click();
  await expect(app.replies.last()).toContainText('It sums the item prices.');
  await app.chooseMode('Default');
  await app.send('[subagents ask]');
  await expect(app.permission).toContainText('Subagent 1 (Check the price rounding) · Run the price tests');
  await expect(app.thread('Explain the cart')).toHaveAttribute('data-state', 'waiting');
  await lines(page).nth(1).click();
  await expect(view(page)).toBeVisible();
  await expect(app.permission).toBeHidden();
  await lines(page).first().click();
  await expect(app.permission.filter({ visible: true })).toContainText('Run the price tests');
  await view(page).getByRole('button', { name: 'Allow' }).click();
  await expect(view(page)).toContainText('Answer: allow.');
  await page.keyboard.press('Escape');
  await expect(app.permission).toHaveCount(0);
  await expect(app.replies.last()).toContainText('Both are done.');
});
