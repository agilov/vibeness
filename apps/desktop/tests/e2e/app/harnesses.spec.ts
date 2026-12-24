import type { Locator } from '@playwright/test';
import { existsSync } from 'node:fs';
import path from 'node:path';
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

test('the button at the bottom of the sidebar leads into the settings and back', async ({ app }) => {
  const { page } = app;
  const sidebar = page.locator('.vn-sidebar');
  const settings = sidebar.getByRole('button', { name: 'Settings', exact: true });
  const place = await settings.boundingBox();
  await settings.click();
  await expect(sidebar.getByRole('navigation', { name: 'Settings' })).toBeVisible();
  const back = sidebar.getByRole('button', { name: 'Chats', exact: true });
  await expect(back).toHaveCount(1);
  expect(await back.boundingBox()).toEqual(place);
  await back.click();
  await expect(settings).toBeVisible();
  await expect(app.threads.first()).toBeVisible();
});

test('Escape leaves the settings, one layer at a time', async ({ app }) => {
  const { page } = app;
  const navigation = page.getByRole('navigation', { name: 'Settings' });
  await app.customize('Import chats');
  const search = page.getByRole('searchbox', { name: 'Search chats' });
  await search.fill('cart');
  await page.keyboard.press('Escape');
  await expect(search).not.toBeFocused();
  await expect(navigation).toBeVisible();

  await page.getByTitle(/^Switch profile/).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menuitem', { name: 'Create profile' })).toBeHidden();
  await expect(navigation).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(navigation).toBeHidden();
  await expect(app.threads.first()).toBeVisible();

  // Without the sidebar there is no button to go back.
  await app.newChat();
  await app.customize('Harnesses');
  await page.getByRole('button', { name: 'Toggle sidebar' }).click();
  await page.keyboard.press('Escape');
  await expect(app.composer).toBeVisible();
});

test('a harness opens below its row, one at a time', async ({ app }) => {
  const { page } = app;
  await app.customize('Harnesses');
  await app.harness('Codex').press('Enter');
  await expect(app.harness('Codex')).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('button', { name: 'Switch account…' }).click();
  await expect(page.getByText('codex logout', { exact: true })).toBeVisible();

  // The terminal covers the settings; Escape brings them back as they were.
  await page.getByRole('button', { name: 'Open terminal' }).click();
  await expect(app.terminal.locator('.xterm-rows')).toContainText('$');
  await page.keyboard.press('Escape');
  await expect(page.getByText('codex logout', { exact: true })).toBeVisible();

  await app.harnessSetting('Connection').getByRole('button').click();
  await expect(app.harnessSetting('Connection')).toContainText('Works');

  // The switch does not open the row it is in.
  await page.getByRole('switch', { name: 'Show Claude Code in the menu' }).click();
  await expect(app.harness('Claude Code')).toHaveAttribute('aria-expanded', 'false');

  await app.harness('Goose').click();
  await expect(app.harness('Codex')).toHaveAttribute('aria-expanded', 'false');
  await page.getByRole('button', { name: 'Add Goose' }).click();
  await expect(page.getByRole('button', { name: 'Install in Terminal' })).toBeVisible();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Add Goose' })).toBeVisible();
  await app.harness('Goose').click();
  await expect(app.harness('Goose')).toHaveAttribute('aria-expanded', 'false');

  await page.getByRole('button', { name: 'Add your own' }).click();
  await expect(app.composer).toContainText('/vibe');
  await expect(app.replies).toHaveCount(0);
});

test('the table of harnesses fits a narrow window', async ({ app }) => {
  const { page } = app;
  await page.setViewportSize({ width: 760, height: 600 });
  await app.customize('Harnesses');
  const row = page.getByRole('row').filter({ has: page.getByRole('button', { name: 'Claude Code', exact: true }) });
  await app.harness('Claude Code').click();
  await expect(app.harnessSetting('Config folder')).toBeVisible();
  const table = (await page.getByRole('table', { name: 'Harnesses' }).boundingBox())!;
  expect((await row.boundingBox())!.width).toBe(table.width);
  const name = await app.harness('Claude Code').evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(name).toBeLessThanOrEqual(0);
});

test('a harness that is not ready opens its settings from a new chat', async ({ app, world, core }) => {
  const { page } = app;
  world.setHarness('codex', 'signed-out');
  await core.api('/providers?refresh=1');
  await app.reload();
  await app.newChat();
  await app.composer.fill('Unsent draft');
  await page.getByTitle(/^Harness: /).click();
  await page.getByRole('menu', { name: 'Select harness' }).getByRole('button', { name: /Codex/ }).click();
  await expect(app.harness('Codex')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('button', { name: 'Sign in in Terminal' })).toBeInViewport();
  world.run('codex', 'login');
  await expect(app.harnessSetting('Account')).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press('Escape');
  await expect(app.composer).toHaveText('Unsent draft');
});

test('a config folder brings its own login, for one profile only', async ({ app, world, core }) => {
  const { page } = app;
  const other = world.writeHomeFile('claude-work/.fake-auth.json', JSON.stringify({ email: 'work@vibeness.test' }));
  world.updateSettings({ pickDirectory: path.dirname(other) });
  const account = async () => {
    const { active } = await core.api<{ active: Array<{ id: string; accountLabel?: string }> }>('/harnesses?refresh=1');
    return active.find((h) => h.id === 'claude')?.accountLabel;
  };
  const usual = await account();

  await app.customize('Harnesses');
  await app.harness('Claude Code').click();
  const folder = app.harnessSetting('Config folder');
  await expect(folder).toContainText('~/.claude');
  await expect(folder.getByRole('button', { name: 'Reset to default' })).toBeHidden();
  await folder.getByRole('button', { name: 'Choose…' }).click();
  await expect(folder).toContainText('~/claude-work');
  await expect(app.harnessSetting('Account')).toContainText('work@vibeness.test');

  await core.api('/profiles', { body: { name: 'Private' } });
  expect(await account()).toBeUndefined();
  await core.api('/profiles/active', { body: { profileId: 'default' } });
  expect(await account()).toBe('work@vibeness.test');

  // The window may have seen the other profile for a moment, and then it has closed the row.
  await app.reload();
  await app.customize('Harnesses');
  await app.harness('Claude Code').click();
  await folder.getByRole('button', { name: 'Reset to default' }).click();
  await expect(folder).toContainText('~/.claude');
  expect(await account()).toBe(usual);
  expect(existsSync(other)).toBe(true);

  // Antigravity has no variable for it.
  await app.harness('Antigravity').click();
  await expect(app.harnessSetting('Account')).toBeVisible();
  await expect(folder).toBeHidden();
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
  await expect(page.getByRole('button', { name: 'Switch account…' })).toBeVisible();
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
