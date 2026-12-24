import { readFileSync } from 'node:fs';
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

    // …and where it is written, so nobody has to search for it.
    await expect(frame.locator('.dt-msg-assistant').last()).toContainText(/Source: \S+playground\/src\/App\.tsx:\d+/);
    const sent = frame.locator('.dt-msg-user .dt-element-chip').last();
    await expect(sent).toHaveAttribute('title', /playground\/src\/App\.tsx:\d+/);
    await expect(sent.locator('.dt-element-chip-where')).toHaveText(/^(App\.tsx)?:\d+$/);
  });

  test('tells the line of an element inside a component, and where that is used', async ({ page }) => {
    const { frame } = await openWebDevtoolsPanel(page);
    await sendChatMessage(frame, '[vibeness page_get_dom {"selector":"[data-plan] h3"}]');
    const reply = frame.locator('.dt-msg-assistant').last();
    await expect(reply).toContainText('"sources"');
    const { sources } = JSON.parse((await reply.innerText()).replace(/^[^{]*/, '')) as { sources: Array<{ name?: string; file: string; line: number }> };
    const code = readFileSync(new URL('../../playground/src/App.tsx', import.meta.url), 'utf8').split('\n');
    expect(code[sources[0].line - 1]).toContain('<h3>{plan}</h3>');
    expect(sources[1].name).toBe('PricingCard');
    expect(code[sources[1].line - 1]).toContain('<PricingCard');
  });

  test('shows colours next to their code', async ({ page }) => {
    const { frame } = await openWebDevtoolsPanel(page);
    await expect(frame.locator('.dt-composer-editor')).toHaveAttribute('autocorrect', 'off');
    await sendChatMessage(frame, '[colors]');
    const swatches = frame.locator('.dt-msg-assistant').last().locator('.color-swatch');
    await expect(swatches).toHaveCount(9);
    await expect(swatches.first()).toHaveCSS('background-image', /^linear-gradient\(rgb\(159, 29, 53\)/);
  });

  test('waits for new code and tells what broke', async ({ page }) => {
    const { frame } = await openWebDevtoolsPanel(page);
    await sendChatMessage(frame, '[vibeness page_wait_for_update]');
    await expect(frame.locator('.dt-msg-assistant').last()).toContainText('"ok": true');
    await sendChatMessage(frame, '[vibeness page_wait_for_update] again');
    await page.waitForTimeout(500);
    await page.evaluate(() => console.error('The cart is gone'));
    await expect(frame.locator('.dt-msg-assistant').last()).toContainText('The cart is gone');
  });
});
