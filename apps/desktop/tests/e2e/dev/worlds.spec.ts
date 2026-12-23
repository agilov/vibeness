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
  await expect(badge(page)).toHaveText('REAL WORLD');
  await badge(page).click();
  await expect(devtools(page).locator('.dt-composer-editor')).toBeVisible({ timeout: 15_000 });
}

/** Clicks a button of the World tool, opening its popover from the chip when needed. */
async function chooseWorld(page: Page, name: string) {
  const button = devtools(page).getByRole('button', { name, exact: true });
  if (!(await button.isVisible())) {
    await devtools(page).getByRole('button', { name: 'World', exact: true }).click();
  }
  await button.click();
}

test('switches the app to fake data while the Web DevTools chat continues', async ({ page, devUrl }) => {
  test.setTimeout(60_000);
  await openDevtools(page, devUrl);
  const chat = devtools(page);
  await page.evaluate(() => localStorage.setItem('vibeness:probe', 'real'));
  await chat.locator('.dt-composer-editor').fill('I live in the real world');
  await chat.locator('.dt-composer-editor').press('Enter');
  await expect(chat.locator('.dt-msg-assistant').last()).toContainText('I live in the real world');

  // Real -> fake, from the World tool inside Web DevTools.
  await chooseWorld(page, 'Fake');
  await expect(badge(page)).toHaveText('FAKE WORLD · ready');
  await expect(page.locator('.vn-thread-item', { hasText: 'Explain the cart' })).toBeVisible();
  await expect(chat.locator('.dt-msg-assistant').last()).toContainText('I live in the real world');
  expect(await page.evaluate(() => localStorage.getItem('vibeness:probe'))).toBeNull();

  // Another scenario, then back.
  await chat.getByRole('button', { name: 'World', exact: true }).click();
  await chat.getByRole('button', { name: /^Everyday work/ }).click();
  await chat.getByRole('option', { name: /^First run/ }).click();
  await chat.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(badge(page)).toHaveText('FAKE WORLD · first-run');
  await expect(page.getByRole('heading', { name: 'Pick an agent to work with' })).toBeVisible();

  // A scenario can bring settings of the page: here, every harness in its own theme.
  await chat.getByRole('button', { name: 'World', exact: true }).click();
  await chat.getByRole('button', { name: /^First run/ }).click();
  await chat.getByRole('option', { name: /^Themes showcase/ }).click();
  await chat.getByRole('button', { name: 'Run', exact: true }).click();
  await expect(badge(page)).toHaveText('FAKE WORLD · showcase');
  await page.locator('.vn-thread-item', { hasText: 'discount codes' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'codex');
  await page.locator('.vn-thread-item', { hasText: 'totals and rounding' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'claude');

  await chooseWorld(page, 'Real');
  await expect(badge(page)).toHaveText('REAL WORLD');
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
  await expect(badge(page)).toHaveText('FAKE WORLD · ready');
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
  await expect(badge(page)).toHaveText('FAKE WORLD · ready');
  if (!(await chat.locator('.dt-composer-editor').isVisible())) await badge(page).click();
  await expect(chat.locator('.dt-msg-assistant').last()).toContainText('Remember the core', { timeout: 15_000 });
});

test('a link continues a chat of the app in Web DevTools', async ({ page, devUrl }) => {
  test.setTimeout(60_000);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: devUrl });
  await page.request.post(`${devUrl}/__world/use`, { data: { world: 'real' } });
  await openDevtools(page, devUrl);
  await page.getByRole('button', { name: 'Customize' }).click();
  await page.getByRole('button', { name: 'Import chats' }).click();
  // Its middle is under the panel.
  await page.locator('.vn-import-title', { hasText: 'Add a discount code field' }).click({ position: { x: 5, y: 5 } });
  const thread = page.locator('.vn-thread-item', { hasText: 'Add a discount code field' });
  await thread.hover();
  await thread.locator('.vn-thread-more-btn').click();
  await page.getByRole('button', { name: 'Copy link' }).click();

  const chat = devtools(page);
  const composer = chat.locator('.dt-composer-editor');
  await composer.click();
  await composer.press('ControlOrMeta+v');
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

  // Nothing is lost when a link leads nowhere.
  await page.evaluate(() => navigator.clipboard.writeText('vibeness://chat/claude/00000000-0000-0000-0000-000000000000'));
  await composer.click();
  await composer.press('ControlOrMeta+v');
  await expect(chat.getByText('This chat is not on this computer.')).toBeVisible();
});

test('rejects world changes from other websites', async ({ request, devUrl }) => {
  const res = await request.post(`${devUrl}/__world/reset`, {
    headers: { 'Content-Type': 'text/plain' },
    data: '{}',
  });
  expect(res.status()).toBe(415);
});
