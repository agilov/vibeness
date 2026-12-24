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
  await expect(page.getByTitle(/Permission mode: /)).toBeVisible();
  await app.composer.click();
  await app.composer.pressSequentially('/');
  await expect(page.getByLabel('Slash commands')).toContainText('review');
});

test('a live refresh picks up new models and context usage follows the selection', async ({ app, world }) => {
  const { page } = app;
  await app.send('before refresh');
  const meter = page.getByLabel('Context usage', { exact: true });
  await expect(meter).toHaveAttribute('title', /128k/);
  world.updateSettings({ agentModels: [
    { modelId: 'gemini-4-neon-high', name: 'Gemini Neon (High)' },
    { modelId: 'gemini-4-carbon-high', name: 'New model' },
  ] });
  await page.getByTitle(/^Model: /).click();
  await page.getByTitle('Refresh models').click();
  await page.getByText('New model', { exact: true }).click();
  await expect(meter).toHaveAttribute('title', 'Context usage pending');
  await app.send('second model');
  await expect(meter).toHaveAttribute('title', /256k/);
  await app.send('[error]');
  await expect(page.locator('.dt-msg-assistant [data-kind="limit"]')).toContainText('usage limit reached');
});
