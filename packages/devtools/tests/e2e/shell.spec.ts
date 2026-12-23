import { expect, test } from '@playwright/test';
import { clearAllThreads, getToggleShortcut, openWebDevtoolsPanel } from './helpers/panel';

test.describe('Floating Shell, Folding & Shortcuts', () => {
  test.beforeEach(async ({ page }) => {
    const { token } = await openWebDevtoolsPanel(page);
    await clearAllThreads(page, token);
  });

  test('folds to 32x32 crystal tile and expands back via button, double-click, and shortcut', async ({
    page,
  }) => {
    const { shell, dragBar, frame } = await openWebDevtoolsPanel(page);

    const initialBox = await shell.boundingBox();
    expect(initialBox).not.toBeNull();
    expect(initialBox!.width).toBeGreaterThanOrEqual(340);
    expect(initialBox!.height).toBeGreaterThanOrEqual(360);

    // 1. Fold via Minimize button
    await page.locator('[data-vite-claude-picker="min-btn"]').click();
    await expect.poll(async () => Math.round((await shell.boundingBox())?.width ?? 0)).toBe(32);
    await expect.poll(async () => Math.round((await shell.boundingBox())?.height ?? 0)).toBe(32);

    // 2. Click folded 32x32 crystal tile to expand back
    await dragBar.click();
    await expect.poll(async () => (await shell.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(340);

    // 3. Double-click empty area of header to fold
    await dragBar.dblclick({ position: { x: 240, y: 18 } });
    await expect.poll(async () => Math.round((await shell.boundingBox())?.width ?? 0)).toBe(32);

    // 4. Global shortcut Cmd+. (macOS) / Ctrl+. (Win/Linux) toggles expand/fold
    const shortcut = await getToggleShortcut(page);
    await page.keyboard.press(shortcut);
    await expect.poll(async () => (await shell.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(340);

    // 5. Esc when focused inside the panel folds it
    const editor = frame.locator('.dt-composer-editor');
    await editor.click();
    await page.keyboard.press('Escape');
    await expect.poll(async () => Math.round((await shell.boundingBox())?.width ?? 0)).toBe(32);

    // 6. Reload preserves folded state in sessionStorage
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(shell).toBeVisible();
    await expect.poll(async () => Math.round((await shell.boundingBox())?.width ?? 0)).toBe(32);

    // Expand back for clean end state
    await dragBar.click();
    await expect.poll(async () => (await shell.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(340);
  });

  test('drags window and clamps inside viewport bounds', async ({ page }) => {
    const { shell, dragBar } = await openWebDevtoolsPanel(page);
    const before = (await shell.boundingBox())!;
    const barBox = (await dragBar.boundingBox())!;

    const startX = barBox.x + barBox.width / 2;
    const startY = barBox.y + barBox.height / 2;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - 120, startY + 60, { steps: 6 });
    await page.mouse.up();

    const after = (await shell.boundingBox())!;
    expect(Math.round(after.x)).toBeLessThan(Math.round(before.x));
    expect(Math.round(after.y)).toBeGreaterThan(Math.round(before.y));
    expect(after.x).toBeGreaterThanOrEqual(8);
    expect(after.y).toBeGreaterThanOrEqual(8);
  });

  test('hide (×) minimizes shell into Vite DevTools dock', async ({ page }) => {
    const { shell } = await openWebDevtoolsPanel(page);
    await page.locator('[data-vite-claude-picker="close-btn"]').click();
    await expect(shell).toBeHidden();
  });

  test('docks to right and left edges, squeezes host page content, and folds sideways into edge tab', async ({
    page,
  }) => {
    const { shell, dragBar } = await openWebDevtoolsPanel(page);
    const dockBtn = page.locator('[data-vite-claude-picker="dock-btn"]');
    const dockMenu = page.locator('[data-vite-claude-picker="dock-menu"]');
    const closeBtn = page.locator('[data-vite-claude-picker="close-btn"]');
    await expect(closeBtn).toBeVisible();

    // 1. Dock right -> full-height right sidebar + squeezes documentElement via paddingRight
    await dockBtn.click();
    await expect(dockMenu).toBeVisible();
    await dockMenu.locator('[data-dock-option="right"]').click();

    await expect(shell).toHaveAttribute('data-dock', 'right');
    await expect(closeBtn).toBeHidden();
    await expect.poll(async () => Math.round((await shell.boundingBox())?.y ?? -1)).toBe(0);
    await expect
      .poll(() => page.evaluate(() => parseInt(getComputedStyle(document.documentElement).paddingRight, 10)))
      .toBeGreaterThanOrEqual(320);

    // 2. Fold sideways -> collapses to protruding 34px right edge tab & releases page padding
    await page.locator('[data-vite-claude-picker="min-btn"]').click();
    await expect(shell).toHaveAttribute('data-folded', 'true');
    await expect.poll(async () => Math.round((await shell.boundingBox())?.width ?? 0)).toBe(34);
    await expect.poll(async () => Math.round((await shell.boundingBox())?.y ?? 99)).toBe(6);
    await expect
      .poll(() => page.evaluate(() => parseInt(getComputedStyle(document.documentElement).paddingRight, 10)))
      .toBe(0);

    // 3. Click protruding edge tab -> expands right sidebar back & squeezes page again
    await dragBar.click();
    await expect(shell).toHaveAttribute('data-folded', 'false');
    await expect
      .poll(() => page.evaluate(() => parseInt(getComputedStyle(document.documentElement).paddingRight, 10)))
      .toBeGreaterThanOrEqual(320);

    // 4. Dock left -> pins to x=0, squeezes via paddingLeft
    await dockBtn.click();
    await dockMenu.locator('[data-dock-option="left"]').click();
    await expect(shell).toHaveAttribute('data-dock', 'left');
    await expect.poll(async () => Math.round((await shell.boundingBox())?.x ?? -1)).toBe(0);
    await expect
      .poll(() => page.evaluate(() => parseInt(getComputedStyle(document.documentElement).paddingLeft, 10)))
      .toBeGreaterThanOrEqual(320);

    // 5. Switch back to Floating window -> clears page padding & restores Hide button
    await dockBtn.click();
    await dockMenu.locator('[data-dock-option="float"]').click();
    await expect(shell).toHaveAttribute('data-dock', 'float');
    await expect(closeBtn).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => parseInt(getComputedStyle(document.documentElement).paddingLeft, 10)))
      .toBe(0);
  });

  test('tools popover opens from composer bar and closes via close button or Escape without folding shell', async ({
    page,
  }) => {
    const { shell, frame } = await openWebDevtoolsPanel(page);
    const toolsBtn = frame.getByTestId('tools-btn');
    const toolsSheet = frame.locator('.vc-popover-sheet');

    await expect(toolsBtn).toBeVisible();
    await toolsBtn.click();
    await expect(toolsSheet).toBeVisible();

    // Pressing Escape closes the Tools popover WITHOUT folding the outer shell
    await toolsSheet.click({ position: { x: 10, y: 10 } });
    await page.keyboard.press('Escape');
    await expect(toolsSheet).toBeHidden();
    await expect(shell).toHaveAttribute('data-folded', 'false');

    // Re-open and close via × button
    await toolsBtn.click();
    await expect(toolsSheet).toBeVisible();
    await frame.locator('.vc-close-btn').click();
    await expect(toolsSheet).toBeHidden();
  });

  test('+ menu attaches page screenshot and area screenshot with auto-fold', async ({ page }) => {
    const { shell, frame } = await openWebDevtoolsPanel(page);
    const plusBtn = frame.locator('.dt-plus-btn');

    // 1. Attach page screenshot
    await plusBtn.click();
    await frame.getByRole('menuitem', { name: 'Attach page screenshot' }).click();
    const pageChip = frame.locator('[data-chip-kind="file"]', { hasText: 'page-screenshot.jpg' });
    await expect(pageChip).toBeVisible({ timeout: 15_000 });

    // 2. Screenshot area: folds shell, drag selection on page, unfolds shell, inserts chip
    await plusBtn.click();
    await frame.getByRole('menuitem', { name: 'Screenshot area' }).click();
    await expect(shell).toHaveAttribute('data-folded', 'true');
    const backdrop = page.locator('[data-vite-claude-picker="area-backdrop"]');
    await expect(backdrop).toBeVisible();

    await page.mouse.move(120, 120);
    await page.mouse.down();
    await page.mouse.move(320, 260, { steps: 5 });
    await page.mouse.up();

    await expect(backdrop).toHaveCount(0);
    await expect(shell).toHaveAttribute('data-folded', 'false');
    const areaChip = frame.locator('[data-chip-kind="file"]', { hasText: 'area-screenshot.jpg' });
    await expect(areaChip).toBeVisible({ timeout: 15_000 });
  });

  test('a new window starts where the last one was left', async ({ page }) => {
    const { shell } = await openWebDevtoolsPanel(page);
    await page.locator('[data-vite-claude-picker="dock-btn"]').click();
    await page.locator('[data-dock-option="right"]').click();
    const edge = page.locator('[data-vite-claude-picker="resize-w"]');
    const box = (await edge.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, 300);
    await page.mouse.down();
    await page.mouse.move(box.x - 150, 300, { steps: 5 });
    await page.mouse.up();
    const width = async (p = shell) => Math.round((await p.boundingBox())?.width ?? 0);
    const chosen = await width();
    expect(chosen).toBeGreaterThan(500);

    // A small window makes it narrower, and that is not remembered.
    await page.setViewportSize({ width: 700, height: 600 });
    await expect.poll(() => width()).toBeLessThan(chosen);

    // Session storage ends with the window, as it does when the app is started again.
    const next = await page.context().newPage();
    await page.close();
    await next.setViewportSize({ width: 1440, height: 900 });
    await next.goto('/');
    const restored = next.locator('[data-vite-claude-picker="shell"]');
    await expect(restored).toBeVisible();
    await expect(restored).toHaveAttribute('data-dock', 'right');
    await expect.poll(() => width(restored)).toBe(chosen);

    // Hidden stays hidden, too.
    await next.locator('[data-vite-claude-picker="dock-btn"]').click();
    await next.locator('[data-dock-option="float"]').click();
    await next.locator('[data-vite-claude-picker="close-btn"]').click();
    await expect(restored).toBeHidden();
    const last = await next.context().newPage();
    await last.goto('/');
    await expect(last.locator('[data-vite-claude-picker="shell"]')).toBeAttached();
    await expect(last.locator('[data-vite-claude-picker="shell"]')).toBeHidden();
  });

  test("docked to the side of the window's buttons, the header keeps clear of them", async ({ page }) => {
    await openWebDevtoolsPanel(page);
    const shell = page.locator('[data-vite-claude-picker="shell"]');
    const header = page.locator('[data-vite-claude-picker="drag-bar"]');
    const dockMenu = page.locator('[data-vite-claude-picker="dock-menu"]');
    const dock = async (side: 'left' | 'right') => {
      await page.locator('[data-vite-claude-picker="dock-btn"]').click();
      await dockMenu.locator(`[data-dock-option="${side}"]`).click();
      await expect(shell).toHaveAttribute('data-dock', side);
    };
    const padding = (side: 'left' | 'right') =>
      header.evaluate((el, side) => getComputedStyle(el)[side === 'left' ? 'paddingLeft' : 'paddingRight'], side);

    // A shell says its buttons reach 70px from the left edge.
    await page.evaluate(() => document.documentElement.style.setProperty('--window-controls-inset-left', '70px'));
    await dock('left');
    await expect.poll(() => padding('left')).toBe('80px');
    await dock('right');
    await expect.poll(() => padding('right')).toBe('10px');

    // Gone, as in full screen.
    await page.evaluate(() => document.documentElement.style.removeProperty('--window-controls-inset-left'));
    await dock('left');
    await expect.poll(() => padding('left')).toBe('11px');
  });
});
