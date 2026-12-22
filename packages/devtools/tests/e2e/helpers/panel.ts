import { expect, type FrameLocator, type Locator, type Page } from '@playwright/test';

export interface PanelHandle {
  shell: Locator;
  dragBar: Locator;
  frame: FrameLocator;
  token: string;
}

/**
 * Returns the OS-appropriate primary modifier key matching host-script.ts's `isMac` check.
 */
export async function getToggleShortcut(page: Page): Promise<string> {
  const isMac = await page.evaluate(() => {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    const platform = nav.userAgentData?.platform || navigator.platform || navigator.userAgent || '';
    return /Mac|iPhone|iPad|iPod/i.test(platform);
  });
  return isMac ? 'Meta+.' : 'Control+.';
}

/**
 * Navigates to the playground app, ensures the Vibeness Web DevTools floating shell is open
 * and its iframe has finished hydrating, and returns convenient locators + auth token.
 */
export async function openWebDevtoolsPanel(page: Page, path = '/'): Promise<PanelHandle> {
  await page.goto(path, { waitUntil: 'domcontentloaded' });

  const shell = page.locator('[data-vite-claude-picker="shell"]');
  await expect(shell).toBeAttached({ timeout: 15_000 });

  // Shell starts minimized in the Vite DevTools dock on a fresh session — open via global shortcut
  // (wrapped in toPass to seamlessly survive a cold-start Vite optimizeDeps reload)
  await expect(async () => {
    await expect(shell).toBeAttached({ timeout: 3_000 });
    if (!(await shell.isVisible())) {
      const shortcut = await getToggleShortcut(page);
      await page.locator('body').click({ position: { x: 4, y: 4 }, force: true });
      await page.keyboard.press(shortcut);
    }
    await expect(shell).toBeVisible({ timeout: 1_500 });
  }).toPass({ timeout: 12_000 });

  const dragBar = page.locator('[data-vite-claude-picker="drag-bar"]');
  const iframeEl = page.locator('iframe[data-vite-claude-picker="iframe"]');
  await expect(iframeEl).toBeVisible();

  const frame = page.frameLocator('iframe[data-vite-claude-picker="iframe"]');
  // Wait for React panel to mount inside the iframe
  await expect(frame.locator('.dt-shell')).toBeVisible({ timeout: 15_000 });

  // Read injected per-session auth token from the iframe window
  const contentFrame = await iframeEl.elementHandle().then((h) => h?.contentFrame());
  const token = await contentFrame!.evaluate(
    () => (window as unknown as { __VIBENESS_WEB_TOKEN__?: string }).__VIBENESS_WEB_TOKEN__ || '',
  );
  expect(token.length).toBeGreaterThan(16);

  return { shell, dragBar, frame, token };
}

/**
 * Deletes all server-side threads via the authenticated API so every test starts clean.
 */
export async function clearAllThreads(page: Page, token: string): Promise<void> {
  // POST /threads returns the full threads list; delete all existing threads so each test starts fresh
  const res = await page.request.post('/__vibeness-web/api/threads', {
    headers: { 'x-vibeness-web-token': token },
    data: {},
  });
  if (!res.ok()) return;
  const data = (await res.json()) as { threads?: Array<{ id: string }> };
  for (const t of data.threads ?? []) {
    await page.request.post('/__vibeness-web/api/threads/delete', {
      headers: { 'x-vibeness-web-token': token },
      data: { threadId: t.id },
    });
  }
}

/**
 * Types a message into the RichChipComposer contenteditable editor and submits it.
 */
export async function sendChatMessage(frame: FrameLocator, text: string): Promise<void> {
  const editor = frame.locator('.dt-composer-editor');
  await expect(editor).toBeVisible();
  await editor.click();
  await editor.fill(text);
  await editor.press('Enter');
}

/**
 * Opens or closes the Tools popover overlay inside the panel iframe.
 */
export async function toggleToolsView(page: Page, expectedView?: 'tools' | 'chat'): Promise<void> {
  const frame = page.frameLocator('iframe[data-vite-claude-picker="iframe"]');
  const toolsBtn = frame.getByTestId('tools-btn');
  const closeBtn = frame.locator('.vc-close-btn');
  const panel = frame.locator('.vc-panel');

  if (!expectedView) {
    if (await panel.isVisible()) {
      await closeBtn.click();
    } else {
      await toolsBtn.click();
    }
    return;
  }

  if (expectedView === 'tools') {
    await expect(async () => {
      if (!(await panel.isVisible())) {
        await toolsBtn.click();
      }
      await expect(panel).toBeVisible({ timeout: 1_500 });
    }).toPass({ timeout: 8_000 });
  } else {
    await expect(async () => {
      if (await panel.isVisible()) {
        await closeBtn.click();
      }
      await expect(panel).toBeHidden({ timeout: 1_500 });
    }).toPass({ timeout: 8_000 });
  }
}
