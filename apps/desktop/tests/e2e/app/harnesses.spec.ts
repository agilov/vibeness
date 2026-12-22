import { expect, test } from '../fixtures';

test.describe('on a clean machine', () => {
  test.use({ scenario: 'first-run' });

  test('notices a harness installed and signed in from the terminal', async ({ app, world }) => {
    await expect(app.page.getByRole('heading', { name: 'Set up a local CLI harness' })).toBeVisible();

    // The commands from the setup page, run by a user in a terminal.
    world.run('npm', 'install', '-g', '@anthropic-ai/claude-code');
    world.run('claude', 'auth', 'login');

    const claude = app.page.getByRole('option', { name: /^Claude Code/ });
    await expect(claude).toContainText('Active', { timeout: 15_000 });
    await claude.click();
    await expect(app.page.getByText('fake@vibeness.test').first()).toBeVisible();
  });
});

test.describe('when signed out', () => {
  test.use({ scenario: 'signed-out' });

  test('asks to sign in', async ({ app }) => {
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
