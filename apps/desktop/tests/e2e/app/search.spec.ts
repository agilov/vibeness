import { seedClaudeCliSession } from '@vibeness/testkit';
import { expect, test, VibenessApp } from '../fixtures';

const field = (app: VibenessApp) => app.page.getByRole('combobox', { name: 'Search chats and settings' });
const results = (app: VibenessApp, group: string) => app.page.getByRole('group', { name: group }).getByRole('option');

test('New and Search are lines of the sidebar, with shortcuts', async ({ app }) => {
  const { page } = app;
  const top = page.locator('.vn-topbar');
  await expect(top.getByRole('button', { name: 'New chat' })).toHaveCount(0);
  await expect(page.locator('.vn-sidebar')).toHaveCSS('width', '270px');

  await page.keyboard.press('ControlOrMeta+n');
  await expect(app.replies).toHaveCount(0);
  await expect(app.composer).toBeFocused();
  await app.composer.fill('Unsent');
  await page.keyboard.press('ControlOrMeta+k');
  await expect(field(app)).toBeFocused();
  await expect(results(app, 'Recent chats')).toHaveText([/Fix checkout total/, /Explain the cart/]);
  await page.keyboard.press('Escape');
  await expect(field(app)).toBeHidden();
  await expect(app.composer).toBeFocused();
  await expect(app.composer).toHaveText('Unsent');

  // Also without the sidebar, and over the settings, which stay open.
  await page.getByRole('button', { name: 'Toggle sidebar' }).click();
  await page.keyboard.press('ControlOrMeta+k');
  await field(app).fill('cart');
  await expect(results(app, 'Chats').first()).toContainText('Explain the cart');
  await page.keyboard.press('Enter');
  await expect(app.replies.last()).toContainText('It sums the item prices.');
});

test('finds settings, and says when there is nothing', async ({ app }) => {
  const { page } = app;
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await field(app).fill('папка конфига');
  await expect(results(app, 'Settings')).toHaveText([/Config folder/]);
  await field(app).press('Enter');
  await expect(app.harnessSetting('Config folder')).toBeVisible();

  await page.keyboard.press('ControlOrMeta+k');
  await field(app).fill('cart zebra');
  await expect(results(app, 'Chats').first()).toBeVisible();
  await field(app).fill('zebra quagga');
  await expect(page.getByText('Nothing found for “zebra quagga”.')).toBeVisible();
  await page.getByRole('button', { name: 'Search for “zebra”' }).click();
  await expect(page.getByText('Nothing found for “zebra”.')).toBeVisible();
  // Escape closes the search only.
  await page.keyboard.press('Escape');
  await expect(app.harnessSetting('Config folder')).toBeVisible();
});

test('sessions that are not here can be imported from the results', async ({ app, world }) => {
  seedClaudeCliSession(world, 'Paint the fence', 'The fence is green.', 40);
  await app.page.keyboard.press('ControlOrMeta+k');
  await field(app).fill('fence green');
  await expect(results(app, 'Not in Vibeness')).toContainText(['Paint the fence']);
  await expect(app.thread('Paint the fence')).toHaveCount(0);
  await field(app).press('Enter');
  await expect(app.thread('Paint the fence')).toBeVisible();
  await expect(app.replies.last()).toContainText('The fence is green.');
});

test.describe('in a long chat', () => {
  test.use({ scenario: 'busy' });

  test('opens the chat at the message, however old', async ({ app }) => {
    const { page } = app;
    await page.keyboard.press('ControlOrMeta+k');
    await field(app).fill('"Step 17 is done"');
    const hit = results(app, 'Chats').filter({ hasText: 'Step 17 is done' }).first();
    await expect(hit.locator('mark').first()).toBeVisible();
    await hit.click();
    const message = page.locator('.vn-found');
    await expect(message).toContainText('Step 17 is done.');
    await expect(message).toBeInViewport();
    await page.waitForTimeout(800);
    await expect(app.replies.filter({ hasText: 'Step 17 is done.' })).toBeInViewport();
  });
});

test('a long profile name is cut off, and the button keeps its width', async ({ app, core, page }) => {
  const button = page.locator('.vn-topbar-profile-btn');
  const width = (await button.boundingBox())!.width;
  await core.api('/profiles', { body: { name: 'A profile with a very long name indeed' } });
  await app.reload();
  await expect(button).toContainText('A profile with a very long');
  expect((await button.boundingBox())!.width).toBe(width);
  await expect(button).toHaveAttribute('title', /very long name indeed/);
});
