import { expect, test } from '@playwright/test';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  clearAllThreads,
  openWebDevtoolsPanel,
  sendChatMessage,
  toggleToolsView,
} from './helpers/panel';
import { WEB_TOOLS_DIR } from './helpers/paths';

const LOCAL_TOOLS_DIR = path.join(WEB_TOOLS_DIR, 'local');
const DEMO_TOOL_FILE = path.join(LOCAL_TOOLS_DIR, 'e2e-demo.tool.tsx');
const DEMO_SERVER_FILE = path.join(LOCAL_TOOLS_DIR, 'e2e-demo.server.ts');
const BROKEN_TOOL_FILE = path.join(LOCAL_TOOLS_DIR, 'e2e-broken.tool.tsx');
const TOAST_TOOL_FILE = path.join(LOCAL_TOOLS_DIR, 'e2e-toast.tool.tsx');

function cleanupTempTools() {
  for (const f of [DEMO_TOOL_FILE, DEMO_SERVER_FILE, BROKEN_TOOL_FILE, TOAST_TOOL_FILE]) {
    try {
      if (existsSync(f)) rmSync(f, { force: true });
    } catch {
      // ignore
    }
  }
}

test.describe('Web DevTools Tools Deck, Live HMR, Server Actions & Error Boundary', () => {
  test.afterEach(() => {
    cleanupTempTools();
  });

  test('built-in Page Theme & Viewport Mode tools mutate host page live without losing React state', async ({
    page,
  }) => {
    const { frame } = await openWebDevtoolsPanel(page);

    // Increment counter on host page first to prove no reload occurs
    await page.locator('#counter-widget .demo-btn-primary').first().click();
    await expect(page.locator('#counter-widget .demo-counter-value')).toHaveText('10');

    // Open Tools view
    await toggleToolsView(page, 'tools');

    // 1. Page Theme tool switches host page to light and back to dark
    const themeTile = frame.locator('.vc-compact-tile', { hasText: 'Page Theme' });
    await expect(themeTile).toBeVisible();
    await themeTile.getByRole('button', { name: 'Light' }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('light');

    await themeTile.getByRole('button', { name: 'Dark' }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');

    // 2. Responsive Viewport tool resizes host #root to 390px Mobile and back to Desktop without reload
    const viewportTile = frame.locator('.vc-compact-tile', { hasText: 'Responsive Viewport' });
    await expect(viewportTile).toBeVisible();
    await viewportTile.getByRole('button', { name: /Mobile/ }).click();
    await expect
      .poll(() => page.evaluate(() => document.getElementById('root')?.getBoundingClientRect().width ?? 0))
      .toBeLessThanOrEqual(410);

    await viewportTile.getByRole('button', { name: 'Desktop' }).click();

    // Host React counter state must still be 10!
    await expect(page.locator('#counter-widget .demo-counter-value')).toHaveText('10');
  });

  test('hot-reloads new local tool + .server.ts action, logs history for MCP, and deletes cleanly via UI', async ({
    page,
  }) => {
    mkdirSync(LOCAL_TOOLS_DIR, { recursive: true });
    const initial = await openWebDevtoolsPanel(page);
    await clearAllThreads(page, initial.token);
    const { frame } = await openWebDevtoolsPanel(page);
    await toggleToolsView(page, 'tools');

    // Write a brand-new tool + server handler on disk while Vite is running
    writeFileSync(
      DEMO_SERVER_FILE,
      `export default {
  async ping(payload: { msg?: string }) {
    return { pong: 'server:' + (payload?.msg || 'ok') };
  },
};\n`,
      'utf8',
    );
    writeFileSync(
      DEMO_TOOL_FILE,
      `import { defineTool, useState } from 'virtual:vibeness-web-sdk';

export default defineTool({
  id: 'e2e-demo',
  title: 'E2E Server Ping',
  description: 'Temporary E2E test tool with server action.',
  category: 'Debug',
  render(ctx) {
    const [res, setRes] = useState('idle');
    const { Button, Badge, Row } = ctx.ui;
    return (
      <Row gap={8}>
        <Button
          variant="primary"
          onClick={async () => {
            const out = await ctx.server.call<{ pong: string }>('ping', { msg: 'hello' });
            setRes(out.pong);
            ctx.log('pinged', out);
          }}
        >
          Run Ping
        </Button>
        <Badge tone="accent">{res}</Badge>
      </Row>
    );
  },
});\n`,
      'utf8',
    );

    // Tool should appear automatically via HMR without manual page refresh
    const demoTile = frame.locator('.vc-compact-tile', { hasText: 'E2E Server Ping' });
    await expect(demoTile).toBeVisible({ timeout: 12_000 });

    // Invoke server action and verify response
    await demoTile.getByRole('button', { name: 'Run Ping' }).click();
    await expect(demoTile).toContainText('server:hello');

    // Switch back to Chat and verify web_devtools_get_history MCP tool sees the logged run
    await toggleToolsView(page, 'chat');
    await sendChatMessage(frame, '[mcp:history]');
    await expect(frame.locator('.dt-msg-assistant').last()).toContainText('e2e-demo');

    // Switch back to Tools, expand card, and delete it via UI confirmation modal
    await toggleToolsView(page, 'tools');
    await expect(demoTile).toBeVisible();
    await demoTile.locator('.vc-compact-more').click();
    const demoCard = frame.locator('.vc-card', { hasText: 'E2E Server Ping' });
    await expect(demoCard).toBeVisible();
    await demoCard.locator('button[title="Delete tool"]').click();

    const confirmDelete = frame.locator('.dt-modal-btn-delete');
    await expect(confirmDelete).toBeVisible();
    await confirmDelete.click();

    await expect(demoCard).toBeHidden({ timeout: 8_000 });
    await expect(demoTile).toBeHidden({ timeout: 8_000 });
    await expect.poll(() => existsSync(DEMO_TOOL_FILE)).toBe(false);
  });

  test('isolates broken tool in ToolErrorBoundary and offers Fix with Agent shortcut', async ({
    page,
  }) => {
    mkdirSync(LOCAL_TOOLS_DIR, { recursive: true });
    writeFileSync(
      BROKEN_TOOL_FILE,
      `import { defineTool } from 'virtual:vibeness-web-sdk';

export default defineTool({
  id: 'e2e-broken',
  title: 'E2E Broken Tool',
  description: 'Intentionally throws to test error boundary.',
  category: 'Debug',
  render() {
    throw new Error('Intentional E2E render explosion');
  },
});\n`,
      'utf8',
    );

    const { frame } = await openWebDevtoolsPanel(page);
    await toggleToolsView(page, 'tools');

    // Other healthy tools must still render
    await expect(frame.locator('.vc-compact-tile', { hasText: 'Page Theme' })).toBeVisible();

    // Broken tool displays error boundary with Fix with Agent button
    const brokenCard = frame.locator('.vc-compact-tile, .vc-card', { hasText: 'E2E Broken Tool' });
    await expect(brokenCard).toBeVisible({ timeout: 10_000 });
    await expect(brokenCard).toContainText('Intentional E2E render explosion');

    await brokenCard.getByRole('button', { name: /Fix with Agent/i }).click();

    // Should switch to Chat view and send the crash-fix prompt with file mention to the agent
    await expect(frame.locator('.dt-msg-user').last()).toContainText('Fix this tool crash');
    await expect(frame.locator('.dt-msg-assistant').last()).toContainText('e2e-broken.tool.tsx');
  });

  test('highlights Tools icon with clickable tooltip when a new tool is created while on Chat view', async ({
    page,
  }) => {
    mkdirSync(LOCAL_TOOLS_DIR, { recursive: true });
    const { frame } = await openWebDevtoolsPanel(page);
    // Ensure we are on Chat view (not Tools)
    await expect(frame.locator('.dt-composer-editor')).toBeVisible();

    // Create a brand-new local tool on disk while user is looking at Chat
    writeFileSync(
      TOAST_TOOL_FILE,
      `import { defineTool } from 'virtual:vibeness-web-sdk';

export default defineTool({
  id: 'e2e-toast',
  title: 'Fresh Toast Tool',
  description: 'Verifies live header toast and highlight jump.',
  category: 'Debug',
  render(ctx) {
    return <ctx.ui.Badge tone="accent">Fresh</ctx.ui.Badge>;
  },
});\n`,
      'utf8',
    );

    // New-tool chip appears right above the Tools button with glowing pulse
    const toast = frame.getByTestId('new-tool-toast');
    await expect(toast).toBeVisible({ timeout: 10_000 });
    await expect(toast).toContainText('Fresh Toast Tool');
    await expect(frame.getByTestId('tools-btn')).toHaveAttribute('data-new-tool-pulse', 'true');

    // Clicking the chip opens the Tools popover and highlights the new tool
    await toast.click();
    await expect(toast).toBeHidden();
    const freshTile = frame.locator('.vc-compact-tile', { hasText: 'Fresh Toast Tool' });
    await expect(freshTile).toBeVisible();
    await expect(freshTile).toHaveAttribute('data-just-created', 'true');
  });

  test('pins a tool into dock popover chip, above-composer bar, and + menu slots', async ({
    page,
  }) => {
    const { frame } = await openWebDevtoolsPanel(page);
    await toggleToolsView(page, 'tools');

    const themeTile = frame.locator('.vc-compact-tile', { hasText: 'Page Theme' });
    await expect(themeTile).toBeVisible();

    // 1. Pin to Quick chip (dock)
    await themeTile.locator('.vc-pin-btn').click();
    await frame.getByRole('menuitemradio', { name: /Quick chip/i }).click();
    await toggleToolsView(page, 'chat');

    const dockChip = frame.locator('[data-tool-slot-chip]', { hasText: 'Page Theme' });
    await expect(dockChip).toBeVisible();
    await dockChip.click();
    await expect(frame.locator('.dt-dock-chip-popover')).toBeVisible();
    await expect(frame.locator('.dt-dock-chip-popover').getByRole('button', { name: 'Dark' })).toBeVisible();

    // 2. Move pin to Bar above input (above-composer)
    await toggleToolsView(page, 'tools');
    await themeTile.locator('.vc-pin-btn').click();
    await frame.getByRole('menuitemradio', { name: /Bar above input/i }).click();
    await toggleToolsView(page, 'chat');
    await expect(frame.getByTestId('above-composer-slot')).toBeVisible();
    await expect(frame.getByTestId('above-composer-slot').getByRole('button', { name: 'Dark' })).toBeVisible();

    // 3. Move pin to Inside + menu (plus-menu)
    await toggleToolsView(page, 'tools');
    await themeTile.locator('.vc-pin-btn').click();
    await frame.getByRole('menuitemradio', { name: /Inside \+ menu/i }).click();
    await toggleToolsView(page, 'chat');
    await frame.locator('.dt-plus-btn').click();
    await expect(frame.getByRole('menuitem', { name: 'Page Theme' })).toBeVisible();

    // Clean up pin back to Tools panel only
    await frame.locator('.dt-plus-btn').click();
    await toggleToolsView(page, 'tools');
    await themeTile.locator('.vc-pin-btn').click();
    await frame.getByRole('menuitemradio', { name: /Tools panel only/i }).click();
  });
});
