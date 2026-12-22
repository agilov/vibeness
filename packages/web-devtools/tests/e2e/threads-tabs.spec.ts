import { expect, test } from '@playwright/test';
import { clearAllThreads, openWebDevtoolsPanel, sendChatMessage } from './helpers/panel';

test.describe('Multi-Thread Management & Multi-Tab Sticky MCP Routing', () => {
  test.beforeEach(async ({ page }) => {
    const { token } = await openWebDevtoolsPanel(page);
    await clearAllThreads(page, token);
  });

  test('supports single-thread inline rename, multi-thread switching, and delete with confirmation', async ({
    page,
  }) => {
    const { frame } = await openWebDevtoolsPanel(page);

    // Create thread 1 by sending a message
    await sendChatMessage(frame, 'Thread one message');
    await expect(frame.locator('.dt-msg-assistant').last()).toContainText('Thread one message');

    // Single thread mode: no chevron, hover reveals inline rename button
    const titleGroup = page.locator('.vv-hdr-title-group');
    await expect(titleGroup).toHaveAttribute('data-mode', 'single');
    await titleGroup.hover();

    const renameBtn = page.locator('button[aria-label="Rename session"]');
    await expect(renameBtn).toBeVisible();
    await renameBtn.click();

    const renameInput = page.locator('.vv-hdr-rename-input');
    await expect(renameInput).toBeVisible();
    await renameInput.fill('Alpha Thread');
    await renameInput.press('Enter');
    await expect(titleGroup).toContainText('Alpha Thread');

    // Create thread 2 via header "+" button
    const newThreadBtn = page.locator('[data-vite-claude-picker="new-thread-btn"]');
    await expect(newThreadBtn).toBeVisible();
    await newThreadBtn.click();

    await sendChatMessage(frame, 'Thread two message');
    await expect(frame.locator('.dt-msg-assistant').last()).toContainText('Thread two message');

    // Multi-thread mode: chevron dropdown opens and lists both threads
    await expect(titleGroup).toHaveAttribute('data-mode', 'multi');
    await page.locator('.vv-hdr-title-btn').click();

    const popover = frame.locator('.dt-threads-popover');
    await expect(popover).toBeVisible();
    await expect(popover).toContainText('Alpha Thread');

    // Switch back to Alpha Thread and verify transcript restored
    await popover.locator('.dt-thread-row', { hasText: 'Alpha Thread' }).click();
    await expect(frame.locator('.dt-msg-assistant')).toContainText('Thread one message');

    // Delete Alpha Thread via dropdown with confirmation modal
    await page.locator('.vv-hdr-title-btn').click();
    await expect(popover).toBeVisible();
    const alphaRow = popover.locator('.dt-thread-row', { hasText: 'Alpha Thread' });
    await alphaRow.hover();
    await alphaRow.locator('.dt-thread-icon-btn-danger').click();

    // Confirmation modal appears inside the panel
    const confirmBtn = frame.locator('.dt-modal-btn-delete');
    await expect(confirmBtn).toBeVisible();
    await confirmBtn.click();

    // Should drop back to single-thread mode with Thread two still intact
    await expect(titleGroup).toHaveAttribute('data-mode', 'single');
    await expect(frame.locator('.dt-msg-assistant')).toContainText('Thread two message');
  });

  test('routes MCP page_click strictly to the bound tab when multiple tabs are open', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const tabA = await context.newPage();
    const tabB = await context.newPage();

    const initial = await openWebDevtoolsPanel(tabA);
    await clearAllThreads(tabA, initial.token);
    const panelA = await openWebDevtoolsPanel(tabA);
    await openWebDevtoolsPanel(tabB);

    // Wait briefly so both tabs register heartbeats with PageMcpServer
    await tabA.waitForTimeout(300);

    // Verify page_list_tabs sees both tabs
    await sendChatMessage(panelA.frame, '[mcp:tabs]');
    const replyTabs = panelA.frame.locator('.dt-msg-assistant').last();
    await expect(replyTabs).toContainText('MCP tabs:');

    // Initial counter values on both tabs are 0
    await expect(tabA.locator('#counter-widget .demo-counter-value')).toHaveText('0');
    await expect(tabB.locator('#counter-widget .demo-counter-value')).toHaveText('0');

    // Ask agent in Tab A to click the +10 button via MCP
    await sendChatMessage(panelA.frame, '[mcp:click #counter-widget .demo-btn-primary]');
    await expect(panelA.frame.locator('.dt-msg-assistant').last()).toContainText('MCP click result:');

    // Tab A's counter must increment to 10; Tab B's counter must stay 0 (sticky routing!)
    await expect(tabA.locator('#counter-widget .demo-counter-value')).toHaveText('10');
    await expect(tabB.locator('#counter-widget .demo-counter-value')).toHaveText('0');

    await context.close();
  });
});
