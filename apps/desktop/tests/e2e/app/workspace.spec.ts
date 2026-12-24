import { existsSync, readFileSync, rmSync } from 'node:fs';
import { expect, test, VibenessApp } from '../fixtures';

const TOOL = `import { defineTool, useState } from 'virtual:vibeness-sdk';
export default defineTool({
  id: 'greeter',
  title: 'Greeter',
  description: 'Says hello',
  category: 'Demo',
  render() {
    const [name] = useState('a tool');
    return <b>Hello from {name}</b>;
  },
});
`;

test('right sidebar is available only in a started chat', async ({ app, page }) => {
  const toggle = page.getByRole('button', { name: 'Toggle right sidebar' });
  const sidebar = page.getByRole('complementary', { name: 'Right sidebar' });
  await app.newChat();
  await expect(toggle).toBeHidden();
  await page.keyboard.press('Control+Backquote');
  await expect(app.terminal).toBeHidden();
  await app.send('First message');
  await expect(app.replies.last()).toContainText('First message');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(sidebar).toBeHidden();
  await app.openPanel('Tools');
  await expect(sidebar).toHaveAttribute('data-panel', 'tools');
  await page.getByRole('button', { name: 'Choose panel' }).click();
  await page.getByRole('button', { name: 'Terminal', exact: true }).click();
  await expect(app.terminal).toBeVisible();
  await toggle.click();
  await expect(sidebar).toBeHidden();
  await page.keyboard.press('ControlOrMeta+j');
  await expect(app.terminal).toBeVisible();
  await app.newChat();
  await expect(sidebar).toBeHidden();
  await expect(toggle).toBeHidden();
});

test('shows a tool as soon as it is written and deletes it', async ({ app, core, world }) => {
  await core.api('/tools/trust', { body: {} });
  await app.openPanel('Tools');
  const file = world.writeWorkspaceFile('.vibeness/tools/greeter.tool.tsx', TOOL);
  await core.api('/tools/trust', { body: {} });
  await expect(app.page.getByText('Hello from a tool')).toBeVisible();

  await app.page.locator('.vc-compact-more').click();
  await app.page.getByRole('button', { name: 'Delete tool' }).click();
  await app.page.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click();
  await expect(app.page.getByText('Hello from a tool')).toBeHidden();
  expect(existsSync(file)).toBe(false);
});

test('never lists Web DevTools tools', async ({ core, world }) => {
  world.writeWorkspaceFile('.vibeness/devtools/shared/greeter.tool.tsx', TOOL);
  const { tools } = await core.api<{ tools: unknown[] }>('/tools');
  expect(tools).toEqual([]);
});

test('runs the terminal inside the sandbox', async ({ app, world }) => {
  await app.openPanel('Terminal');
  await expect(app.terminal).toBeVisible();
  await expect(app.terminal.getByTitle(/^New terminal in/)).toBeInViewport({ ratio: 1 });
  await expect(app.terminal.locator('.xterm-rows')).toContainText('$'); // the prompt
  await app.terminal.locator('.xterm').click();
  await app.page.keyboard.type('env > "$HOME/env.txt"; pwd > "$HOME/terminal.txt"\n');
  await expect.poll(() => existsSync(`${world.home}/terminal.txt`)).toBe(true);
  // Neither terminals nor agents may get the key of the core.
  expect(readFileSync(`${world.home}/env.txt`, 'utf8')).not.toMatch(/VIBENESS_(TOKEN|PORT)=/);
});

test.describe('with updates upstream', () => {
  test.use({ scenario: 'updates' });

  test('lists them', async ({ app }) => {
    await app.customize('Git & Updates');
    await expect(app.page.getByText('2 incoming')).toBeVisible();
    await expect(app.page.getByText('undefined')).toHaveCount(0);
  });
});

test.describe('with a remote host', () => {
  test.use({ scenario: 'remote' });

  test('chats on the other machine', async ({ app }) => {
    await app.newChat();
    await app.page.getByTitle(/^Target machine/).click();
    await app.page.getByText('fake-server').first().click();
    await app.send('Hello, server');
    await expect(app.replies.last()).toContainText('Hello, server');
  });
});

test('without its source, as an application, offers no changes to itself', async ({ page, world, launch }) => {
  rmSync(`${world.source}/apps/desktop/package.json`);
  const app = new VibenessApp(page);
  await app.open((await launch()).url);
  await app.customize('Git & Updates');
  await expect(page.getByText('came as an application, without its source code')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Check updates' })).toBeDisabled();
  await expect(page.getByRole('button', { name: /with AI/ })).toHaveCount(0);
});
