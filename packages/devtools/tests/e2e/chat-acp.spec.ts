import { expect, test } from '@playwright/test';
import { clearAllThreads, openWebDevtoolsPanel, sendChatMessage } from './helpers/panel';

test.describe('Chat, Streaming, Composer & ACP Protocol', () => {
  test.beforeEach(async ({ page }) => {
    const { token } = await openWebDevtoolsPanel(page);
    await clearAllThreads(page, token);
  });

  test('streams markdown reply and keeps model selector opening upward on welcome screen', async ({
    page,
  }) => {
    const { frame } = await openWebDevtoolsPanel(page);

    // Model trigger should open upward on the welcome screen
    const modelBtn = frame.locator('button[aria-label="Select model"]');
    await expect(modelBtn).toBeVisible();
    const triggerBox = (await modelBtn.boundingBox())!;
    await modelBtn.click();

    const modelPopover = frame.locator('.dt-model-popover');
    await expect(modelPopover).toBeVisible();
    const popBox = (await modelPopover.boundingBox())!;
    expect(popBox.y + popBox.height).toBeLessThanOrEqual(triggerBox.y + 4);

    // Close popover by clicking trigger again
    await modelBtn.click();
    await expect(modelPopover).toBeHidden();

    // Send a prompt and verify Markdown streaming reply
    await sendChatMessage(frame, 'Hello Vibeness Web DevTools E2E');
    await expect(frame.locator('.dt-msg-assistant').last()).toContainText('Mock reply');
    await expect(frame.locator('.dt-msg-assistant').last()).toContainText('Hello Vibeness Web DevTools E2E');
  });

  test('discards the previous context window until usage arrives for the new model', async ({ page }) => {
    const { frame } = await openWebDevtoolsPanel(page);
    const meter = frame.getByLabel('Context usage', { exact: true });
    await sendChatMessage(frame, 'first model');
    await expect(meter).toHaveAttribute('title', /128k/);
    await frame.getByRole('button', { name: 'Select model' }).click();
    await frame.locator('.dt-model-row').filter({ hasText: 'Carbon' }).click();
    await expect(meter).toHaveAttribute('title', 'Context usage pending');
    await meter.click();
    await expect(frame.locator('.dt-context-popover')).toContainText('Awaiting usage');
    await meter.click();
    await sendChatMessage(frame, 'second model');
    await expect(meter).toHaveAttribute('title', /256k/);
  });

  test('refreshes the model list and keeps the reason a turn stopped in chat', async ({ page }) => {
    const { frame } = await openWebDevtoolsPanel(page);
    await sendChatMessage(frame, 'before refresh');
    await expect(frame.locator('.dt-msg-assistant').last()).toContainText('before refresh');
    await frame.getByRole('button', { name: 'Select model' }).click();
    const result = page.waitForResponse((r) => r.url().includes('/providers/probe'));
    await frame.getByTitle('Refresh models').click();
    expect((await result).ok()).toBe(true);
    await frame.getByRole('button', { name: 'Select model' }).click();
    await sendChatMessage(frame, '[error]');
    const failure = frame.locator('.dt-msg-assistant [data-kind="limit"]');
    await expect(failure).toContainText('usage limit reached');
    await frame.getByLabel('Dismiss error').click();
    await expect(failure).toBeVisible();
  });

  test('renders live PlanCard checklist and keeps collapsed ActivityGroup strictly single-line', async ({
    page,
  }) => {
    const { frame } = await openWebDevtoolsPanel(page);

    await sendChatMessage(frame, '[plan] run checks');

    const plan = frame.locator('.dt-plan');
    await expect(plan).toBeVisible();
    await expect(plan.locator('.dt-plan-item')).toHaveCount(2);
    await expect(plan).toContainText('Inspect page layout');
    await expect(plan).toContainText('Verify single-line activity indicator');

    // Collapsed activity summary with very long command must stay single-line (<= 34px tall)
    const summary = frame.locator('.dt-activity-summary').first();
    await expect(summary).toBeVisible();
    const summaryBox = (await summary.boundingBox())!;
    expect(summaryBox.height).toBeLessThanOrEqual(34);

    await expect(frame.locator('.dt-msg-assistant').last()).toContainText('Plan executed and verified.');
  });

  test('handles interactive PermissionCard allow and deny flows', async ({ page }) => {
    const { frame } = await openWebDevtoolsPanel(page);

    // Allow flow
    await sendChatMessage(frame, '[permission] allow test');
    const permCard = frame.locator('.dt-perm-card');
    await expect(permCard).toBeVisible();
    await permCard.getByRole('button', { name: 'Allow once' }).click();
    await expect(permCard).toBeHidden();
    await expect(frame.locator('.dt-msg-assistant').last()).toContainText(
      'Permission outcome: selected:allow_once',
    );

    // Deny flow
    await sendChatMessage(frame, '[permission] deny test');
    await expect(permCard).toBeVisible();
    await permCard.getByRole('button', { name: 'Deny' }).click();
    await expect(permCard).toBeHidden();
    await expect(frame.locator('.dt-msg-assistant').last()).toContainText(
      'Permission outcome: selected:reject_once',
    );
  });

  test('supports queued messages (add, edit, delete) while agent is streaming and cancel', async ({
    page,
  }) => {
    const { frame } = await openWebDevtoolsPanel(page);

    // Trigger slow stream
    await sendChatMessage(frame, '[slow] first turn');
    await expect(frame.locator('.dt-stop-pill')).toBeVisible();

    // Queue two follow-up messages while streaming
    await sendChatMessage(frame, 'Queued message A');
    await sendChatMessage(frame, 'Queued message B');

    const queueTray = frame.locator('.dt-queue-tray');
    await expect(queueTray).toBeVisible();
    await expect(queueTray.locator('.dt-queue-row')).toHaveCount(2);

    // Delete the second queued message
    const rowB = queueTray.locator('.dt-queue-row', { hasText: 'Queued message B' });
    await rowB.locator('.dt-queue-btn-danger').click();
    await expect(queueTray.locator('.dt-queue-row')).toHaveCount(1);

    // Wait for slow stream to finish and queued message A to auto-send
    await expect(frame.locator('.dt-msg-assistant', { hasText: 'Queued message A' })).toBeVisible({
      timeout: 12_000,
    });
    await expect(queueTray).toBeHidden();
  });

  test('slash command 2-pane autocomplete and @file mention chips work end-to-end', async ({
    page,
  }) => {
    const { frame } = await openWebDevtoolsPanel(page);

    // First turn initializes the ACP session and populates availableCommands
    await sendChatMessage(frame, 'init commands');
    await expect(frame.locator('.dt-msg-assistant').last()).toContainText('init commands');

    const editor = frame.locator('.dt-composer-editor');
    await editor.click();
    await editor.pressSequentially('/');

    const slashPopover = frame.locator('.dt-slash-popover');
    await expect(slashPopover).toBeVisible();
    await expect(slashPopover).toContainText('vibe');

    // Description side-pane should show on right
    const descPane = frame.locator('.dt-slash-desc-pane');
    await expect(descPane).toBeVisible();

    // "All matching commands" row expands the full list side pane
    const allRow = frame.locator('.dt-slash-all-row');
    if (await allRow.isVisible()) {
      await allRow.hover();
      await expect(frame.locator('.dt-slash-all-pane')).toBeVisible();
    }

    // Clear slash and test @file mention
    await editor.fill('');
    await editor.pressSequentially('@package.json');
    const mentionPopover = frame.locator('.dt-mention-popover');
    await expect(mentionPopover).toBeVisible();
    await mentionPopover.locator('.dt-mention-item', { hasText: 'package.json' }).first().click();

    await expect(frame.locator('.dt-inline-mention-chip')).toBeVisible();
    await editor.pressSequentially(' inspect');
    await editor.press('Enter');

    await expect(frame.locator('.dt-msg-assistant').last()).toContainText('files:[package.json]');
  });
  test('a pasted screenshot opens over the panel, from the composer and from a sent message', async ({
    page,
  }) => {
    const { frame } = await openWebDevtoolsPanel(page);

    // A 640×400 picture, wider than the panel.
    const png = await page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 400;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#2f6b5e';
      ctx.fillRect(0, 0, 640, 400);
      const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    });
    await frame.locator('input[type="file"]').setInputFiles({
      name: 'screen.png',
      mimeType: 'image/png',
      buffer: Buffer.from(png),
    });

    const viewer = frame.locator('.dt-image-viewer');
    const composerChip = frame.locator('.dt-inline-file-chip[data-opens-image="true"]');
    await expect(composerChip).toBeVisible();
    await composerChip.click();
    await expect(viewer).toBeVisible();
    await expect(viewer).toContainText('screen.png');

    // Fitted to the panel at first, its own size after a click on it.
    const img = viewer.locator('img');
    const panelWidth = await frame.locator('body').evaluate((b) => b.clientWidth);
    expect((await img.boundingBox())!.width).toBeLessThanOrEqual(panelWidth);
    await img.click();
    await expect(viewer).toHaveAttribute('data-size', 'actual');
    // 640 and its 1px border on each side.
    await expect.poll(async () => (await img.boundingBox())!.width).toBe(642);

    // Esc closes the picture, not the panel.
    await page.keyboard.press('Escape');
    await expect(viewer).toBeHidden();
    await expect(frame.locator('.dt-shell')).toBeVisible();

    const editor = frame.locator('[contenteditable="true"]').first();
    await editor.click();
    await editor.pressSequentially('look');
    await editor.press('Enter');

    const sentChip = frame.locator('.dt-msg-user [data-opens-image="true"]').last();
    await expect(sentChip).toBeVisible();
    await sentChip.click();
    await expect(viewer).toBeVisible();
    await viewer.locator('.dt-image-viewer-close').click();
    await expect(viewer).toBeHidden();
  });
});
