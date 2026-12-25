import { expect, test as base, type Page } from '@playwright/test';
import { DESKTOP_ROOT, FAKE_AGENT_PATH, createWorld, findFreePort } from '@vibeness/testkit';
import { spawn } from 'node:child_process';
import path from 'node:path';

/**
 * Runs `bun run dev` with another sandbox standing in for the developer's real machine, so the
 * spec can check that the two worlds never mix.
 */
const test = base.extend<object, { devUrl: string }>({
  devUrl: [
    async ({}, use) => {
      const real = createWorld({ scenario: 'ready' });
      real.writeWorkspaceFile('src/cart.ts', 'export const total = 1;\n');
      real.commitWorkspace();
      const [uiPort, gatewayPort] = [await findFreePort(), await findFreePort()];
      const url = `http://localhost:${uiPort}`;
      let log = '';
      const dev = spawn('bun', ['run', 'scripts/dev.ts'], {
        cwd: DESKTOP_ROOT,
        env: {
          ...process.env,
          // Also the harnesses: nothing here may reach the developer's own Claude.
          ...real.env,
          PATH: `${real.env.PATH}${path.delimiter}${process.env.PATH}`,
          VIBENESS_PORT: String(gatewayPort),
          VIBENESS_UI_PORT: String(uiPort),
          VIBENESS_VITE_CACHE_DIR: path.join(real.dir, 'tmp', 'vite'),
          VIBENESS_HOME: real.vibenessHome,
          VIBENESS_WORKSPACE: real.workspace,
          VIBENESS_FAKE_WORLD_DIR: path.join(real.dir, 'tmp', 'fake-world'),
          VIBENESS_WEB_STORE_DIR: path.join(real.dir, 'tmp', 'devtools'),
          // The agent behind Web DevTools.
          VIBENESS_TEST_AGENT: FAKE_AGENT_PATH,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      dev.stdout.on('data', (d) => (log += d));
      dev.stderr.on('data', (d) => (log += d));
      try {
        await expect
          .poll(() => fetch(`${url}/__world/state`).then((r) => r.ok, () => false), { timeout: 30_000 })
          .toBe(true);
        await use(url);
      } catch (err) {
        throw new Error(`${err}\n\nOutput of bun run dev:\n${log}`);
      } finally {
        const exited = new Promise((resolve) => dev.once('exit', resolve));
        dev.kill('SIGTERM');
        await exited;
        real.destroy();
      }
    },
    { scope: 'worker', timeout: 60_000 },
  ],
});

// One dev server for the whole file.
test.describe.configure({ mode: 'serial' });

const badge = (page: Page) => page.getByTestId('world-badge');
const devtools = (page: Page) => page.frameLocator('iframe[data-vite-claude-picker="iframe"]');

async function openDevtools(page: Page, url: string) {
  await page.goto(url);
  await expect(page.locator('html')).toHaveAttribute('data-world', 'real');
  await expect(badge(page)).toHaveText('');
  await badge(page).click();
  await expect(devtools(page).locator('.dt-composer-editor')).toBeVisible({ timeout: 15_000 });
  await expect(badge(page)).toBeHidden();
}

const openTool = (page: Page, name: 'Dev' | 'Sandbox') => devtools(page).getByRole('button', { name, exact: true }).click();

test('switches the app to fake data while the Web DevTools chat continues', async ({ page, devUrl }) => {
  test.setTimeout(60_000);
  await openDevtools(page, devUrl);
  const chat = devtools(page);
  await page.evaluate(() => localStorage.setItem('vibeness:probe', 'real'));
  await chat.locator('.dt-composer-editor').fill('I live in the real world');
  await chat.locator('.dt-composer-editor').press('Enter');
  await expect(chat.locator('.dt-msg-assistant').last()).toContainText('I live in the real world');

  // With the user's own data nothing offers test data, but for one line.
  await openTool(page, 'Dev');
  await expect(chat.getByRole('button', { name: 'Restart core' })).toBeVisible();
  await expect(chat.getByText('Everyday work')).toHaveCount(0);
  await chat.getByRole('button', { name: /Open a sandbox/ }).click();
  await expect(chat.getByText('Your chats stay untouched')).toBeVisible();
  await chat.getByRole('button', { name: /^Everyday work/ }).click();
  await expect(badge(page)).toHaveText('SANDBOX · Everyday work');
  await expect(page.locator('.vn-thread-item', { hasText: 'Explain the cart' })).toBeVisible();
  await expect(chat.locator('.dt-msg-assistant').last()).toContainText('I live in the real world');
  expect(await page.evaluate(() => localStorage.getItem('vibeness:probe'))).toBeNull();

  // Another scenario, then back.
  await openTool(page, 'Sandbox');
  await chat.getByRole('button', { name: /Another sandbox/ }).click();
  await chat.getByRole('button', { name: /^First run/ }).click();
  await expect(badge(page)).toHaveText('SANDBOX · First run');
  await expect(page.getByRole('heading', { name: 'Pick an agent to work with' })).toBeVisible();

  await openTool(page, 'Sandbox');
  await chat.getByRole('button', { name: 'Back to my data' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-world', 'real');
  await expect(badge(page)).toHaveText('');
  await expect(chat.locator('.dt-msg-assistant').last()).toContainText('I live in the real world');
  expect(await page.evaluate(() => localStorage.getItem('vibeness:probe'))).toBe('real');
});

test('restarts under an open page, which goes on without a reload', async ({ page, devUrl }) => {
  test.setTimeout(60_000);
  const restart = (part: string) => page.request.post(`${devUrl}/__world/restart`, { data: { part } });
  await openDevtools(page, devUrl);
  const chat = devtools(page);
  await chat.locator('.dt-composer-editor').fill('Remember the core');
  await chat.locator('.dt-composer-editor').press('Enter');
  await expect(chat.locator('.dt-msg-assistant').last()).toContainText('Remember the core');
  await page.request.post(`${devUrl}/__world/use`, { data: { world: 'fake', scenario: 'ready' } });
  await expect(badge(page)).toHaveText('SANDBOX · Everyday work');
  await page.evaluate(() => Object.assign(window, { sameLoad: true }));

  expect((await restart('core')).ok()).toBe(true);
  await page.locator('.vn-thread-item', { hasText: 'Explain the cart' }).click();
  const composer = page.getByRole('textbox', { name: 'Chat message input' });
  await composer.fill('Still there?');
  await composer.press('Enter');
  await expect(page.locator('.dt-msg-assistant').last()).toContainText('Still there?');
  expect(await page.evaluate(() => 'sameLoad' in window)).toBe(true);
  await expect(chat.locator('.dt-msg-assistant').last()).toContainText('Remember the core');

  // Vite and Web DevTools: the page loads again by itself, and the chat is still there.
  expect((await restart('ui')).ok()).toBe(true);
  await expect.poll(() => page.evaluate(() => 'sameLoad' in window).catch(() => true), { timeout: 20_000 }).toBe(false);
  await expect(badge(page)).toHaveText('SANDBOX · Everyday work');
  if (!(await chat.locator('.dt-composer-editor').isVisible())) await badge(page).click();
  await expect(chat.locator('.dt-msg-assistant').last()).toContainText('Remember the core', { timeout: 15_000 });
});

test('the key of browsers reloads the window, also from Web DevTools', async ({ page, devUrl }) => {
  const reloads = async (press: () => Promise<void>) => {
    await page.evaluate(() => Object.assign(window, { sameLoad: true }));
    await press();
    await expect.poll(() => page.evaluate(() => 'sameLoad' in window).catch(() => true)).toBe(false);
  };
  await page.request.post(`${devUrl}/__world/use`, { data: { world: 'real' } });
  await openDevtools(page, devUrl);
  await page.getByRole('textbox', { name: 'Chat message input' }).click({ position: { x: 5, y: 5 } });
  await reloads(() => page.keyboard.press('ControlOrMeta+r'));
  const composer = devtools(page).locator('.dt-composer-editor');
  await expect(composer).toBeVisible({ timeout: 15_000 });
  await composer.click();
  await reloads(() => page.keyboard.press('ControlOrMeta+r'));
});

test('a chat moves from the app to Web DevTools and back', async ({ page, devUrl }) => {
  test.setTimeout(60_000);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: devUrl });
  await page.request.post(`${devUrl}/__world/use`, { data: { world: 'real' } });
  await openDevtools(page, devUrl);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Import chats' }).click();
  // Its middle is under the panel.
  await page.locator('.vn-import-title', { hasText: 'Add a discount code field' }).click({ position: { x: 5, y: 5 } });
  const thread = page.locator('.vn-thread-item', { hasText: 'Add a discount code field' });
  await thread.hover();
  await thread.locator('.vn-thread-more-btn').click();
  await page.getByRole('button', { name: 'Move to Web DevTools' }).click();

  await expect(page.getByText('Link copied.')).toBeVisible();

  const chat = devtools(page);
  const composer = chat.locator('.dt-composer-editor');
  await composer.click();
  await composer.press('ControlOrMeta+v');
  await expect(thread).toHaveCount(0);
  await expect(chat.locator('.dt-msg-user').last()).toContainText('Add a discount code field');
  await expect(composer).toHaveText('');
  await composer.fill('Go on here');
  await composer.press('Enter');
  await expect(chat.locator('.dt-msg-assistant').last()).toContainText('Go on here');

  // What an answer changed can be taken back.
  await composer.fill('[write src/hello.ts hello]');
  await composer.press('Enter');
  const changes = chat.locator('.dt-changes');
  await expect(changes).toContainText('hello.ts changed');
  await changes.getByRole('button', { name: /hello\.ts/ }).click();
  await changes.locator('.dt-changes-file').click();
  await expect(changes.locator('.dt-changes-diff')).toContainText('+hello');
  await changes.getByRole('button', { name: 'Undo' }).click();
  await expect(changes).toContainText('hello.ts undone');
  await changes.getByRole('button', { name: 'Redo' }).click();
  await expect(changes).toContainText('hello.ts changed');

  // The agent can wait for its own changes, the core included.
  await composer.fill('[vibeness page_wait_for_update]');
  await composer.press('Enter');
  await expect(chat.locator('.dt-msg-assistant').last()).toContainText('"ok": true');
  expect(await (await page.request.get(`${devUrl}/__world/settled`)).json()).toEqual({ code: 'current', detail: null });

  // And back again.
  await chat.getByRole('button', { name: 'Add context or options' }).click();
  await chat.getByRole('menuitem', { name: 'Move to Vibeness' }).click();
  await expect(chat.getByText('Link copied.')).toBeVisible();
  const field = page.getByRole('textbox', { name: 'Chat message input' });
  await field.click({ position: { x: 5, y: 5 } });
  await field.press('ControlOrMeta+v');
  await expect(thread).toHaveCount(1);
  await expect(chat.getByText('Link copied.')).toBeHidden();

  // Nothing is lost when a link leads nowhere.
  await page.evaluate(() => navigator.clipboard.writeText('vibeness://chat/claude/00000000-0000-0000-0000-000000000000'));
  await composer.click();
  await composer.press('ControlOrMeta+v');
  await expect(chat.getByText('This chat is not on this computer.', { exact: false })).toBeVisible();
});

test('rejects world changes from other websites', async ({ request, devUrl }) => {
  const res = await request.post(`${devUrl}/__world/reset`, {
    headers: { 'Content-Type': 'text/plain' },
    data: '{}',
  });
  expect(res.status()).toBe(415);
});
