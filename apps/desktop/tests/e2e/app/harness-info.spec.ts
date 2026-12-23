import { expect, test } from '../fixtures';

test('a new chat knows the harness before it has started', async ({ app, core, launch, world }) => {
  const { page } = app;
  const pick = async () => {
    await app.newChat();
    const option = page.getByRole('menu', { name: 'Select harness' }).getByRole('button', { name: /^Codex/ });
    await expect(async () => {
      if (!(await option.isVisible())) await page.getByTitle(/^Harness: /).click();
      await option.click({ timeout: 1_000 });
    }).toPass();
  };
  await pick();
  await app.send('Hello, Codex');
  await expect(app.replies.last()).toContainText('Hello, Codex');
  await core.stop();

  // After a restart, with an agent that cannot even start.
  world.updateSettings({ agentStartError: 'No network' });
  await app.open((await launch()).url);
  await pick();
  await expect(app.error).toContainText('No network');
  await expect(page.getByTitle(/^Model: Gemini Neon/)).toBeVisible();
  await expect(page.getByTitle(/^Permission mode/)).toBeVisible();
  await app.composer.click();
  await app.composer.pressSequentially('/');
  await expect(page.getByLabel('Slash commands')).toContainText('review');
});
