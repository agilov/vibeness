import type { Locator } from '@playwright/test';
import { expect, test } from '../fixtures';

async function expectCentered(content: Locator) {
  await expect(content).toBeVisible();
  const offset = await content.evaluate((element) => {
    const box = element.getBoundingClientRect();
    return Math.max(
      Math.abs(box.x + box.width / 2 - innerWidth / 2),
      Math.abs(box.y + box.height / 2 - innerHeight / 2),
    );
  });
  expect(offset).toBeLessThanOrEqual(1);
}

test.describe('on a clean machine', () => {
  test.use({ scenario: 'first-run' });

  test('sets up the chosen agent, then shows the tour', async ({ app, world }) => {
    const page = app.page;
    await expect(page.getByRole('heading', { name: 'Pick an agent to work with' })).toBeVisible();
    await page.getByRole('button', { name: /^Claude Code/ }).click();
    await expect(page.getByRole('heading', { name: 'Set up Claude Code' })).toBeVisible();

    // The commands from the setup step, run by a user in a terminal.
    world.run('npm', 'install', '-g', '@anthropic-ai/claude-code');
    world.run('claude', 'auth', 'login');

    await expect(page.getByRole('heading', { name: 'You’re all set' })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Take the tour' }).click();
    const tour = page.getByRole('dialog');
    await expect(tour.getByRole('heading', { name: 'Your chats' })).toBeVisible();
    await tour.getByRole('button', { name: 'Next' }).click();
    await expect(tour.getByRole('heading', { name: 'New chat' })).toBeVisible();
    await tour.getByRole('button', { name: 'Skip tour' }).click();
    await expect(tour).toBeHidden();

    // Finished once, never again.
    await app.reload();
    await expect(page.locator('.dt-composer-box')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Pick an agent to work with' })).toBeHidden();
  });
});

test.describe('when coming from the CLI', () => {
  test.use({ scenario: 'returning' });

  test('offers the last used agent and imports its sessions', async ({ app }) => {
    const page = app.page;
    await expect(page.getByRole('heading', { name: 'You’re using Claude Code' })).toBeVisible();
    await expect(page.getByText('14 sessions')).toBeVisible();
    await page.getByRole('button', { name: 'Import sessions' }).click();

    await page.getByRole('textbox', { name: 'Search sessions' }).fill('cart');
    await expect(page.getByRole('list', { name: 'Sessions' }).getByRole('listitem')).toHaveCount(3);
    await page.getByText('Select found').click(); // unselect the found ones
    await page.getByRole('textbox', { name: 'Search sessions' }).fill('');
    await page.getByRole('button', { name: 'Import 11 sessions' }).click();

    await expect(page.getByText('11 sessions moved over')).toBeVisible();
    await page.getByRole('button', { name: 'Start working' }).click();
    await expect(app.thread('Add a discount code field')).toBeVisible();
  });
});

test.describe('when signed out', () => {
  test.use({ scenario: 'signed-out' });

  test('asks to sign in', async ({ app }) => {
    await expect(app.page.getByRole('heading', { name: 'You’re using Claude Code' })).toBeVisible();
    await app.page.getByRole('button', { name: 'Sign in to Claude Code' }).click();
    await expect(app.page.getByText('claude auth login').first()).toBeVisible();
  });
});

test('reports every harness state', async ({ core, world }) => {
  world.setHarness('codex', 'signed-out');
  world.setHarness('agy', 'missing');
  const { providers } = await core.api<{ providers: Array<{ id: string; health: string }> }>(
    '/providers?refresh=1',
  );
  expect(Object.fromEntries(providers.map((p) => [p.id, p.health]))).toEqual({
    claude: 'ready',
    codex: 'not_logged_in',
    agy: 'not_installed',
  });
});

test('settings replace chats and open one harness or a new /vibe draft', async ({ app }) => {
  const { page } = app;
  const sidebar = page.locator('.vn-sidebar');
  await expect(sidebar.locator('button .lucide-settings')).toBeVisible();
  await app.customize('Harnesses');
  await expect(sidebar.getByRole('navigation', { name: 'Settings' })).toBeVisible();
  await expect(sidebar.locator('.vn-sidebar-footer')).toBeHidden();
  const grid = page.getByRole('group', { name: 'Available harnesses' });
  await grid.getByRole('button', { name: /Codex/ }).click();
  await expect(grid).toBeHidden();
  await expectCentered(page.locator('.vn-hdetail-card'));
  await page.getByText('Switch account').click();
  await expect(page.getByText('codex logout', { exact: true })).toBeVisible();
  await expectCentered(page.locator('.vn-hdetail-card'));
  await expect(sidebar).toBeHidden();
  await expect(page.getByRole('button', { name: 'Toggle right sidebar' })).toBeHidden();
  await expect(page.getByRole('banner').getByRole('button')).toHaveCount(1);
  await page.getByRole('button', { name: 'Open terminal' }).click();
  await expect(app.terminal.locator('.xterm-rows')).toContainText('$');
  await expect(page.locator('.vn-right-sidebar')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.getByText('codex logout', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(sidebar.getByRole('navigation', { name: 'Settings' })).toBeVisible();
  await expect(grid).toBeVisible();
  await page.getByRole('button', { name: 'Add your own' }).click();
  await expect(app.composer).toContainText('/vibe');
  await expect(sidebar.getByRole('button', { name: 'Settings' })).toBeVisible();
  await expect(app.replies).toHaveCount(0);
});

test('additional profiles do not inherit system logins even with a legacy payload', async ({ core }) => {
  const { profile } = await core.api<{ profile: { id: string } }>('/profiles', {
    body: {
      name: 'Private',
      harnesses: { codex: { mode: 'system' }, claude: { mode: 'inherit', inheritFromProfileId: 'default' } },
    },
  });
  const statuses = async (profileId: string) => {
    await core.api('/profiles/active', { body: { profileId } });
    const { providers } = await core.api<{ providers: Array<{ id: string; health: string }> }>(
      '/providers?refresh=1',
    );
    return Object.fromEntries(providers.map((p) => [p.id, p.health]));
  };
  expect(await statuses(profile.id)).toEqual({
    claude: 'not_logged_in', codex: 'not_logged_in', agy: 'not_logged_in',
  });
  expect(await statuses('default')).toEqual({ claude: 'ready', codex: 'ready', agy: 'ready' });
});

test('Escape from harness setup restores the new chat draft', async ({ app }) => {
  const { page } = app;
  await app.newChat();
  await app.composer.fill('Unsent draft');
  await page.getByTitle(/^Harness: /).click();
  await page.getByText('Add or configure harness').click();
  await expect(page.getByText('Switch account')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(app.composer).toHaveText('Unsent draft');
  await expect(page.getByRole('button', { name: 'Toggle right sidebar' })).toBeHidden();
});

test('Escape from profile setup restores the chat draft and the open tools panel', async ({ app }) => {
  const { page } = app;
  await app.thread('Explain the cart').click();
  await expect(app.replies.last()).toContainText('It sums');
  await app.composer.fill('Unsent draft');
  await app.openPanel('Tools');
  await page.getByTitle(/^Switch profile/).click();
  await page.getByRole('menuitem', { name: 'Create profile' }).click();
  await expect(page.getByRole('heading', { name: 'New profile' })).toBeVisible();
  await expect(app.composer).toBeHidden();
  await expect(page.locator('.vn-right-sidebar')).toBeHidden();
  await expect(page.locator('.vn-sidebar')).toBeHidden();
  await page.keyboard.press('Control+Backquote');
  await expect(app.terminal).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(app.composer).toHaveText('Unsent draft');
  await expect(page.locator('.vn-right-sidebar')).toHaveAttribute('data-panel', 'tools');
  await expect(page.locator('.vn-right-sidebar')).toBeVisible();
});

test('profile editor goes back to the same settings section, one Escape at a time', async ({ app }) => {
  const { page } = app;
  await app.customize('Remote Hosts');
  await page.getByTitle(/^Switch profile/).click();
  await page.getByRole('menuitem', { name: 'Create profile' }).click();
  await expect(page.getByRole('heading', { name: 'New profile' })).toBeVisible();
  await expectCentered(page.locator('.vn-page-card'));
  await expect(page.locator('.vn-sidebar')).toBeHidden();
  await page.getByLabel('Pick custom color').click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Custom color picker' })).toBeHidden();
  await expect(page.getByRole('heading', { name: 'New profile' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Remote Hosts' })).toHaveAttribute('data-active', 'true');
  await expect(page.getByRole('button', { name: 'Toggle right sidebar' })).toBeHidden();
});

test('a tall focused page scrolls without moving Back', async ({ app }) => {
  const { page } = app;
  await page.setViewportSize({ width: 800, height: 420 });
  await page.getByTitle(/^Switch profile/).click();
  await page.getByRole('menuitem', { name: 'Create profile' }).click();
  await expect(page.getByRole('heading', { name: 'New profile' })).toBeInViewport({ ratio: 1 });
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await save.scrollIntoViewIfNeeded();
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeInViewport({ ratio: 1 });
});
