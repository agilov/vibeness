import { expect } from '@playwright/test';
import type { RunningCore, ScenarioName, World } from '@vibeness/testkit';
import type { VibenessApp } from './fixtures';

/**
 * Walks through the screens of the app, for tests that look at all of them: themes and layout.
 * Add a new screen here and those tests cover it.
 */
interface Walk {
  scenario: ScenarioName;
  walk(ctx: { app: VibenessApp; core: RunningCore; world: World }, at: (screen: string) => Promise<void>): Promise<void>;
}

const TOOL = `import { defineTool, useState } from 'virtual:vibeness-sdk';
export default defineTool({
  id: 'plan', title: 'Customer plan', description: 'Switch the test customer', category: 'Shop',
  render(ctx) {
    const [plan, setPlan] = useState('Pro');
    const { Button, Row } = ctx.ui;
    return <Row gap={6}>{['Free', 'Pro'].map((p) => (
      <Button key={p} variant={p === plan ? 'primary' : 'secondary'} onClick={() => setPlan(p)}>{p}</Button>
    ))}</Row>;
  },
});
`;

export const WALKS: Record<string, Walk> = {
  chat: {
    scenario: 'ready',
    async walk({ app }, at) {
      const { page } = app;
      await app.thread('Fix checkout total').click();
      await expect(app.replies.last()).toContainText('needs tests');
      await at('chat');
      await page.getByTitle(/^Permission mode/).click();
      await at('permission modes');
      await page.keyboard.press('Escape');
      await page.locator('.dt-footer-right .vn-md-trigger, .dt-footer-right button').first().click();
      await at('models');
      await page.keyboard.press('Escape');

      await app.newChat();
      await at('welcome');
      await page.getByRole('button', { name: 'Add context or options' }).click();
      await at('plus menu');
      await page.keyboard.press('Escape');
      await page.getByTitle(/^Harness: /).click();
      await at('harnesses menu');
      await page.keyboard.press('Escape');

      for (const [marker, done] of [
        ['[markdown]', 'src/cart.ts'],
        ['[thinking]', 'Answer after thinking.'],
        ['[edit]', 'File edited.'],
        ['[plan]', 'Plan executed'],
      ]) {
        await app.send(marker);
        await expect(app.replies.last()).toContainText(done);
        await expect(page.getByRole('button', { name: /Stop/ })).toBeHidden({ timeout: 20_000 });
      }
      await at('rich answers');
      await app.composer.click();
      await app.composer.pressSequentially('/');
      await expect(page.getByLabel('Slash commands')).toBeVisible();
      await at('slash commands');
      await app.composer.fill('');
      await app.send('[crash]');
      await expect(app.error).toBeVisible();
      await at('error');
    },
  },

  permission: {
    scenario: 'ready',
    async walk({ app }, at) {
      await app.newChat();
      await app.page.getByTitle(/^Permission mode/).click();
      await app.page.getByRole('menu').getByRole('button', { name: /^Default/ }).click();
      await app.send('[permission always]');
      await expect(app.permission).toBeVisible();
      await at('permission request');
    },
  },

  workspace: {
    scenario: 'ready',
    async walk({ app, core, world }, at) {
      const { page } = app;
      await core.api('/tools/trust', { body: {} });
      world.writeWorkspaceFile('.vibeness/tools/plan.tool.tsx', TOOL);
      await core.api('/tools/trust', { body: {} });
      await app.thread('Explain the cart').click();
      await expect(app.replies.last()).toContainText('It sums');

      await page.getByTitle(/^Switch profile/).click();
      await at('profiles menu');
      await page.keyboard.press('Escape');
      await page.mouse.click(700, 300);
      const thread = app.thread('Explain the cart');
      await thread.hover();
      await thread.locator('.vn-thread-more-btn').click();
      await at('chat menu');
      await page.locator('.vn-thread-menu-item-danger').click();
      await expect(page.locator('.vn-confirm-dialog')).toBeVisible();
      await at('delete chat');
      await page.keyboard.press('Escape');
      await page.locator('.vn-confirm-dialog').getByRole('button', { name: /Cancel/ }).click({ timeout: 500 }).catch(() => {});

      await page.getByRole('button', { name: 'Toggle right sidebar' }).click();
      await at('right sidebar');
      await page.getByRole('button', { name: 'Tools', exact: true }).click();
      await expect(page.getByText('Customer plan').first()).toBeVisible();
      await at('tools');
      await page.getByRole('button', { name: 'Choose panel' }).click();
      await page.getByRole('button', { name: 'Terminal', exact: true }).click();
      await expect(app.terminal.locator('.xterm-rows')).toContainText('$');
      await at('terminal');
      await page.getByRole('button', { name: 'Toggle right sidebar' }).click();
    },
  },

  settings: {
    scenario: 'ready',
    async walk({ app }, at) {
      const { page } = app;
      await page.getByTitle(/^Switch profile/).click();
      await page.getByRole('menuitem').first().hover();
      await page.getByTitle(/^Edit /).first().dispatchEvent('click');
      await at('profile');
      await page.getByRole('button', { name: 'Back', exact: true }).click();
      await page.getByRole('button', { name: 'Settings' }).click();
      await at('design system');
      await page.getByRole('button', { name: 'Harnesses', exact: true }).click();
      const tiles = page.getByRole('group', { name: 'Available harnesses' });
      await expect(tiles).toBeVisible();
      await at('harness grid');
      await tiles.getByRole('button', { name: /Codex/ }).click();
      await page.getByText('Switch account').click();
      await at('harness account');
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Remote Hosts' }).click();
      await at('remote hosts');
      await page.getByRole('button', { name: 'Import chats' }).click();
      await expect(page.locator('.vn-import-row').first()).toBeVisible();
      await at('import sessions');
      await app.newChat();
      await page.getByTitle(/^Harness: /).click();
      await page.getByRole('menu', { name: 'Select harness' }).getByRole('button').last().click();
      await at('harnesses');
    },
  },

  tasks: {
    scenario: 'ready',
    async walk({ app, world }, at) {
      const { page } = app;
      world.writeWorkspaceFile('src/cart.ts', 'export const total = 1;');
      world.commitWorkspace();
      await app.openPanel('Tasks');
      await at('no tasks');
      await page.getByRole('button', { name: 'New task' }).click();
      await page.getByLabel(/^Title/).fill('Round the total');
      await page.getByLabel('What to do').fill(
        '[write src/cart.ts export const total = 2;] [write docs/cart.md # Cart] [vibeness report_result {"summary":"The total is rounded."}]',
      );
      await page.getByLabel('May change').fill('src');
      await at('new task');
      await page.getByRole('button', { name: 'Add task' }).click();
      await at('task not started');
      await page.getByRole('button', { name: 'Start' }).click();
      await expect(page.getByText('This chat works on the task')).toBeVisible();
      await at('chat of a task');
      await page.getByRole('button', { name: 'Review changes' }).click();
      await page.getByRole('button', { name: /src\/cart\.ts/ }).click();
      await expect(page.locator('.vn-task-diff')).toContainText('+export const total = 2;');
      await at('review of a task');
      await page.getByRole('button', { name: 'Drop' }).click();
      await at('drop a task');
    },
  },

  'all harnesses': {
    scenario: 'mixed',
    async walk({ app }, at) {
      for (const [title, answer] of [
        ['Round the checkout total', 'needs tests'],
        ['Discount code field', '12 tests'],
        ['Why is search slow?', 'Wait 150 ms'],
      ]) {
        await app.thread(title).click();
        await expect(app.replies.last()).toContainText(answer);
        await at(title);
      }
    },
  },

  'many chats': {
    scenario: 'busy',
    async walk({ app }, at) {
      await expect(app.threads.first()).toBeVisible();
      await app.page.getByTitle('Group, sort & display').click();
      await at('sidebar options');
    },
  },

  updates: {
    scenario: 'updates',
    async walk({ app }, at) {
      await app.customize('Git & Updates');
      await expect(app.page.getByText('2 incoming')).toBeVisible();
      await at('updates');
    },
  },

  remote: {
    scenario: 'remote',
    async walk({ app }, at) {
      await app.newChat();
      await app.page.getByTitle(/^Target machine/).click();
      await expect(app.page.getByText('fake-server').first()).toBeVisible();
      await at('machines');
      await app.page.keyboard.press('Escape');
      await app.customize('Remote Hosts');
      await expect(app.page.getByText('fake-server').first()).toBeVisible();
      await at('paired host');
    },
  },

  'first run': {
    scenario: 'first-run',
    async walk({ app }, at) {
      await expect(app.page.getByRole('heading', { name: 'Pick an agent to work with' })).toBeVisible();
      await at('pick an agent');
      await app.page.getByRole('button', { name: /^Claude Code/ }).click();
      await expect(app.page.getByRole('heading', { name: 'Set up Claude Code' })).toBeVisible();
      await at('set up an agent');
    },
  },

  returning: {
    scenario: 'returning',
    async walk({ app }, at) {
      const { page } = app;
      await expect(page.getByText('14 sessions')).toBeVisible();
      await at('agent found');
      await page.getByRole('button', { name: 'Import sessions' }).click();
      await expect(page.getByRole('list', { name: 'Sessions' }).getByRole('listitem')).toHaveCount(14);
      await at('wizard import');
      await page.getByRole('button', { name: 'Skip' }).click();
      await at('all set');
      await page.getByRole('button', { name: 'Take the tour' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await at('tour');
    },
  },
};
