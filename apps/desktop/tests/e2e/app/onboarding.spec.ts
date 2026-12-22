import { rmSync } from 'node:fs';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { expect, test, VibenessApp } from '../fixtures';

const TOUR = [
  'Your chats',
  'New chat',
  'Tell the agent what to do',
  'Agent and model',
  'Project folder',
  'Built-in terminal',
  'Tools and Customize',
];

const heading = (page: Page, name: string) => page.getByRole('heading', { name });

async function skipToTour(page: Page) {
  await page.getByRole('button', { name: 'Skip' }).click();
  await page.getByRole('button', { name: 'Take the tour' }).click();
  return page.getByRole('dialog');
}

test.describe('on a clean machine', () => {
  test.use({ scenario: 'first-run' });

  test('installs and signs in with the Run buttons, then chats', async ({ app, core }) => {
    const { page } = app;
    await page.setViewportSize({ width: 1160, height: 760 }); // the window Vibeness opens with
    await page.getByRole('button', { name: /^Claude Code/ }).click();
    await page.getByRole('button', { name: 'Run' }).click();
    await expect(app.terminal).toBeVisible();
    await expect(page.getByText('Waiting for sign-in…')).toBeVisible({ timeout: 15_000 });
    // One terminal, and the next command is not hidden behind it.
    expect((await core.api<{ sessions: unknown[] }>('/terminal')).sessions).toHaveLength(1);
    await expect(page.getByRole('button', { name: 'Run' })).toBeInViewport({ ratio: 1 });
    await page.getByRole('button', { name: 'Run' }).click();
    await expect(heading(page, 'You’re all set')).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Start working' }).click();
    await expect(app.terminal).toBeHidden();
    await app.send('Hello after setup');
    await expect(app.replies.last()).toContainText('Hello after setup');
    await expect(app.error).toBeHidden();
  });

  test('goes back and sets up another agent', async ({ app, world }) => {
    const { page } = app;
    await page.getByRole('button', { name: /^Claude Code/ }).click();
    await page.getByRole('button', { name: 'Back' }).click();
    await page.getByRole('button', { name: /^Codex/ }).click();
    await expect(heading(page, 'Set up Codex')).toBeVisible();
    world.setHarness('codex', 'ready');
    await expect(page.getByText('Codex is connected')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Start working' }).click();
    await expect(page.locator('.dt-footer-right')).toContainText('Codex');
    await app.send('Hello, Codex');
    await expect(app.replies.last()).toContainText('Hello, Codex');
  });
});

test.describe('when signed out', () => {
  test.use({ scenario: 'signed-out' });

  test('chats right after signing in', async ({ app, world }) => {
    const { page } = app;
    await page.getByRole('button', { name: 'Sign in to Claude Code' }).click();
    world.run('claude', 'auth', 'login');
    await expect(heading(page, 'You’re all set')).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Start working' }).click();
    await app.send('Signed in now');
    await expect(app.replies.last()).toContainText('Signed in now');
    await expect(app.error).toBeHidden();
  });
});

test.describe('when coming from the CLI', () => {
  test.use({ scenario: 'returning' });

  test('switches to another installed agent', async ({ app }) => {
    const { page } = app;
    await page.getByRole('radio', { name: /^Codex/ }).click();
    await expect(heading(page, 'You’re using Codex')).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByRole('button', { name: 'Start working' }).click();
    await expect(page.locator('.dt-footer-right')).toContainText('Codex');
  });

  test('skips the import and stays finished after a restart', async ({ app, core, launch }) => {
    const { page } = app;
    await page.getByRole('button', { name: 'Skip' }).click();
    await expect(page.getByText('moved over')).toBeHidden();
    await page.getByRole('button', { name: 'Start working' }).click();
    await expect(page.locator('.dt-composer-box')).toBeVisible();
    await expect(app.thread('Add a discount code field')).toBeHidden();

    await core.stop();
    await app.open((await launch()).url);
    await expect(page.locator('.dt-composer-box')).toBeVisible();
    await expect(heading(page, 'You’re using Claude Code')).toBeHidden();
  });

  test('comes back when closed half-way', async ({ app }) => {
    const { page } = app;
    await page.getByRole('button', { name: 'Import sessions' }).click();
    await app.reload();
    await expect(heading(page, 'You’re using Claude Code')).toBeVisible();
  });

  test('explains a failed import and lets the user retry', async ({ app }) => {
    const { page } = app;
    await page.getByRole('button', { name: 'Import sessions' }).click();
    await page.route('**/cli-sessions/import*', (route) =>
      route.fulfill({ status: 500, json: { ok: false, error: 'Disk is full' } }),
    );
    const submit = page.getByRole('button', { name: 'Import 14 sessions' });
    await submit.click();
    await expect(page.getByText('Disk is full')).toBeVisible();

    await page.unroute('**/cli-sessions/import*');
    await submit.click();
    await expect(page.getByText('14 sessions moved over')).toBeVisible();
  });

  test('needs at least one session to import', async ({ app }) => {
    const { page } = app;
    await page.getByRole('button', { name: 'Import sessions' }).click();
    await page.getByRole('textbox', { name: 'Search sessions' }).fill('no such session');
    await expect(page.getByText('Nothing matches “no such session”.')).toBeVisible();
    await page.getByRole('textbox', { name: 'Search sessions' }).fill('');
    await page.getByText('Select all').click();
    await expect(page.getByRole('button', { name: 'Import 0 sessions' })).toBeDisabled();
  });

  test('walks through the whole tour', async ({ app }) => {
    const { page } = app;
    const tour = await skipToTour(page);
    for (const [i, title] of TOUR.entries()) {
      await expect(heading(page, title)).toBeVisible();
      await expect(tour.getByText(`${i + 1} of ${TOUR.length}`)).toBeVisible();
      await expect(tour.locator('.vn-tour-card')).toBeInViewport({ ratio: 1 });
      if (i < TOUR.length - 1) await tour.getByRole('button', { name: 'Next' }).click();
    }
    await tour.getByRole('button', { name: 'Finish' }).click();
    await expect(tour).toBeHidden();
    await app.send('After the tour');
    await expect(app.replies.last()).toContainText('After the tour');
  });

  test('drives the tour from the keyboard', async ({ app }) => {
    const { page } = app;
    const tour = await skipToTour(page);
    await expect(heading(page, TOUR[0])).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(heading(page, TOUR[1])).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(heading(page, TOUR[2])).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(heading(page, TOUR[1])).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tour).toBeHidden();
  });

  test.describe('in the smallest window', () => {
    test.use({ viewport: { width: 760, height: 520 } });

    test('keeps every step and tour card reachable', async ({ app }) => {
      const { page } = app;
      const fits = () =>
        page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
      await page.getByRole('button', { name: 'Import sessions' }).click();
      await expect(page.getByRole('button', { name: 'Import 14 sessions' })).toBeInViewport({ ratio: 1 });
      expect(await fits()).toBe(true);
      const tour = await skipToTour(page);
      const total = Number((await tour.locator('.vn-tour-count').textContent())?.split(' of ')[1]);
      expect(total).toBe(TOUR.length);
      for (let i = 1; i <= total; i++) {
        await expect(tour.getByText(`${i} of ${total}`)).toBeVisible();
        await expect(tour.locator('.vn-tour-card')).toBeInViewport({ ratio: 1 });
        await tour.getByRole('button', { name: i < total ? 'Next' : 'Finish' }).click();
      }
      await expect(tour).toBeHidden();
    });
  });
});

test('is not shown to someone who already has chats', async ({ page, world, launch }) => {
  // Chats from a version that had no wizard and left no mark about it.
  rmSync(path.join(world.home, '.vibeness/onboarding.json'));
  const app = new VibenessApp(page);
  await app.open((await launch()).url);
  await expect(app.thread('Fix checkout total')).toBeVisible();
  await expect(app.page.locator('.dt-composer-box')).toBeVisible();
  await expect(app.page.locator('.vn-onb')).toBeHidden();
});
