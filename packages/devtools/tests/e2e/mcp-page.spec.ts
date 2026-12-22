import { expect, test } from '@playwright/test';
import { clearAllThreads, openWebDevtoolsPanel, sendChatMessage } from './helpers/panel';

test.describe('Live-Page MCP Tools & Element Picker', () => {
  test.beforeEach(async ({ page }) => {
    const { token } = await openWebDevtoolsPanel(page);
    await clearAllThreads(page, token);
  });

  test('executes page_snapshot and page_click via real MCP server', async ({ page }) => {
    const { frame } = await openWebDevtoolsPanel(page);

    // Snapshot host page via MCP
    await sendChatMessage(frame, '[mcp:snapshot]');
    await expect(frame.locator('.dt-msg-assistant').last()).toContainText('MCP snapshot:');

    // Click +10 button via MCP and verify host React state updates
    await expect(page.locator('#counter-widget .demo-counter-value')).toHaveText('0');
    await sendChatMessage(frame, '[mcp:click #counter-widget .demo-btn-primary]');
    await expect(page.locator('#counter-widget .demo-counter-value')).toHaveText('10');
  });

  test('picks an element from the host page and inserts an element chip into the composer', async ({
    page,
  }) => {
    const { shell, frame } = await openWebDevtoolsPanel(page);

    // Open the "+" context menu and click "Pick element"
    const plusBtn = frame.locator('.dt-plus-btn');
    await expect(plusBtn).toBeVisible();
    await plusBtn.click();
    await frame.locator('.dt-menu-item', { hasText: 'Pick element' }).click();

    // Shell auto-folds while picking so it doesn't obscure the page
    await expect.poll(async () => Math.round((await shell.boundingBox())?.width ?? 0)).toBe(32);

    // Click the #counter-widget heading on the host page
    const target = page.locator('#counter-widget h2');
    await target.hover();
    await target.click();

    // Shell expands back and composer contains an element chip
    await expect.poll(async () => (await shell.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(340);
    const chip = frame.locator('.dt-inline-chip');
    await expect(chip).toBeVisible();

    // Send with a prompt and verify agent receives element details
    const editor = frame.locator('.dt-composer-editor');
    await editor.click();
    await editor.pressSequentially(' inspect heading');
    await editor.press('Enter');

    await expect(frame.locator('.dt-msg-assistant').last()).toContainText('Interactive Counter');
  });
});
