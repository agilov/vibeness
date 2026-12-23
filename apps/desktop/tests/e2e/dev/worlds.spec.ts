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
      const [uiPort, gatewayPort] = [await findFreePort(), await findFreePort()];
      const url = `http://localhost:${uiPort}`;
      let log = '';
      const dev = spawn('bun', ['run', 'scripts/dev.ts'], {
        cwd: DESKTOP_ROOT,
        env: {
          ...process.env,
          VIBENESS_PORT: String(gatewayPort),
          VIBENESS_UI_PORT: String(uiPort),
          VIBENESS_VITE_CACHE_DIR: path.join(real.dir, 'tmp', 'vite'),
          VIBENESS_HOME: real.vibenessHome,
          VIBENESS_WORKSPACE: real.workspace,
          VIBENESS_FAKE_WORLD_DIR: path.join(real.dir, 'tmp', 'fake-world'),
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

test('rejects world changes from other websites', async ({ request, devUrl }) => {
  const res = await request.post(`${devUrl}/__world/reset`, {
    headers: { 'Content-Type': 'text/plain' },
    data: '{}',
  });
  expect(res.status()).toBe(415);
});
