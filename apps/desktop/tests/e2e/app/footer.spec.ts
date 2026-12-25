import { expect, test } from '../fixtures';

test('the line under the message shows the branch, the harness as an icon and the mode', async ({ app, world }) => {
  const { page } = app;
  world.writeWorkspaceFile('src/cart.ts', 'export const total = 1;');
  world.commitWorkspace();
  await app.thread('Fix checkout total').click();
  await expect(app.replies.last()).toContainText('needs tests');
  const branch = page.getByTitle(/^Git branch: /);
  const model = page.getByTitle(/^Model: /);
  await expect(model).toHaveText(/\(Auto\)$/);
  await expect(page.locator('.dt-footer-right')).not.toContainText('Claude Code');
  await expect(model).toHaveAttribute('title', /Harness: Claude/);

  // The usual branch is not worth a mention.
  await expect(branch).toBeHidden();
  world.git(world.workspace, 'checkout', '-q', '-b', 'discount-codes');
  await app.send('What changed?');
  await expect(branch).toHaveText('discount-codes');

  await app.chooseMode('Default');
  await expect(model).toHaveText(/\(Default\)$/);
});

test('menus stay inside the window and beside the right sidebar', async ({ app, world }) => {
  const { page } = app;
  const inside = async (menu: string, right: number) => {
    const box = (await page.getByRole('menu', { name: menu }).boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(right);
  };
  world.writeWorkspaceFile('src/cart.ts', 'export const total = 1;');
  world.commitWorkspace();
  world.git(world.workspace, 'checkout', '-q', '-b', 'feature/discount-codes-for-returning-customers');
  await page.setViewportSize({ width: 1060, height: 480 });
  await app.thread('Fix checkout total').click();
  await expect(app.replies.last()).toContainText('needs tests');
  await app.openPanel('Tools');
  const panel = (await page.locator('.vn-right-sidebar').boundingBox())!;
  const model = page.getByTitle(/^Model: /);
  const meter = (await page.getByRole('button', { name: 'Context usage' }).boundingBox())!;
  expect(meter.x + meter.width).toBeLessThanOrEqual(panel.x);
  await model.click();
  await page.getByRole('button', { name: /^Permission mode/ }).click();
  await inside('Select model', panel.x);
  await page.keyboard.press('Escape');

  await page.setViewportSize({ width: 560, height: 480 });
  await app.newChat();
  for (const trigger of [/^Remote host|^Target machine/, /click to choose folder/]) {
    await page.getByTitle(trigger).click();
    const box = (await page.locator('.dt-custom-popover').boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(560);
    await page.getByTitle(trigger).click();
  }
});

test('a new chat names its harness, a started one shows only the icon', async ({ app }) => {
  await expect(app.page.getByTitle(/^Harness: /)).toHaveCount(0);
  await app.newChat();
  await expect(app.page.getByTitle(/^Harness: /)).toHaveText('Claude Code');
});
