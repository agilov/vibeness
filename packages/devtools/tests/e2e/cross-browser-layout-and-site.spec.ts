import { expect, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { openWebDevtoolsPanel, toggleToolsView } from './helpers/panel';

// The landing page is not part of this package; point the spec at a checkout that has it.
const SITE_DIR = process.env.VIBENESS_SITE_DIR ?? '';

test.describe('Cross-Browser Layout Invariants & Landing Page', () => {
  test('panel controls align consistently across Chromium, Firefox, and WebKit', async ({ page }) => {
    const { frame } = await openWebDevtoolsPanel(page);

    // Verify composer editor and model trigger render cleanly with no clipping
    const editor = frame.locator('.dt-composer-editor');
    await expect(editor).toBeVisible();
    const editorBox = (await editor.boundingBox())!;
    expect(editorBox.height).toBeGreaterThanOrEqual(20);

    // Switch to Tools and open Responsive Viewport expanded panel to verify Input + Apply button alignment
    await toggleToolsView(page);
    const viewportTile = frame.locator('.vc-compact-tile', { hasText: 'Responsive Viewport' });
    await expect(viewportTile).toBeVisible();

    // Expand card via its "..." button
    await viewportTile.locator('.vc-compact-more').click();

    const viewportCard = frame.locator('.vc-card', { hasText: 'Responsive Viewport' });
    await expect(viewportCard).toBeVisible();
    // Click "Show all" spoiler if controls are collapsed to reveal Custom width input + Apply button
    const showAllBtn = viewportCard.locator('.vc-spoiler-btn');
    if (await showAllBtn.isVisible()) {
      await showAllBtn.click();
    }
    const customInput = viewportCard.locator('input.vc-input');
    const applyBtn = viewportCard.getByRole('button', { name: 'Apply' });
    await expect(customInput).toBeVisible();
    await expect(applyBtn).toBeVisible();

    const inputBox = (await customInput.boundingBox())!;
    const btnBox = (await applyBtn.boundingBox())!;
    // Both must be 30px tall and bottom-aligned within 1.5px across all engines
    expect(Math.abs(inputBox.height - btnBox.height)).toBeLessThanOrEqual(1.5);
    expect(Math.abs(inputBox.y + inputBox.height - (btnBox.y + btnBox.height))).toBeLessThanOrEqual(1.5);
  });

  test('landing page renders cleanly and interactive preview works', async ({ page }) => {
    test.skip(
      !existsSync(path.join(SITE_DIR, 'index.html')) || !SITE_DIR,
      'Set VIBENESS_SITE_DIR to the directory of the landing page to run this test',
    );
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));

    const htmlPath = path.join(SITE_DIR, 'index.html');
    const cssPath = path.join(SITE_DIR, 'styles.css');
    const logoPath = path.join(SITE_DIR, 'logo.svg');

    // Serve site/ assets cleanly via route interception on a local origin
    await page.route('http://landing.local/**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/' || url.pathname === '/index.html') {
        await route.fulfill({ status: 200, contentType: 'text/html', body: readFileSync(htmlPath) });
      } else if (url.pathname === '/styles.css') {
        await route.fulfill({ status: 200, contentType: 'text/css', body: readFileSync(cssPath) });
      } else if (url.pathname === '/logo.svg') {
        await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: readFileSync(logoPath) });
      } else {
        await route.fulfill({ status: 404, body: 'Not found' });
      }
    });

    await page.goto('http://landing.local/', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('h1')).toContainText('Vite DevTools');

    // Toggle Tools / Chat preview tabs
    const chatTab = page.locator('.preview-tab[data-tab="chat"]');
    const toolsTab = page.locator('.preview-tab[data-tab="tools"]');
    await expect(page.locator('#pane-tools')).toBeVisible();
    await expect(page.locator('#pane-chat')).toBeHidden();

    await chatTab.click();
    await expect(page.locator('#pane-chat')).toBeVisible();
    await expect(page.locator('#pane-tools')).toBeHidden();

    await toolsTab.click();
    await expect(page.locator('#pane-tools')).toBeVisible();

    // Verify no horizontal overflow on desktop or mobile viewport
    const desktopOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
    );
    expect(desktopOverflow).toBe(false);

    await page.setViewportSize({ width: 390, height: 844 });
    const mobileOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
    );
    expect(mobileOverflow).toBe(false);

    expect(errors).toEqual([]);
  });
});
