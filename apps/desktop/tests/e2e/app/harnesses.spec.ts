import { expect, test } from '../fixtures';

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
