import { expect, test } from '@playwright/test';
import { clearAllThreads, openWebDevtoolsPanel, sendChatMessage } from './helpers/panel';

test.describe('Claude Provider Support & Harness Onboarding', () => {
  test.beforeEach(async ({ page }) => {
    const { token } = await openWebDevtoolsPanel(page);
    await clearAllThreads(page, token);
  });

  test('switches to Claude Code provider and shows onboarding when selecting an unready harness', async ({
    page,
  }) => {
    const { frame } = await openWebDevtoolsPanel(page);

    // Open provider dropdown on welcome screen (first .dt-meta-trigger in footer-left)
    const providerBtn = frame.locator('.dt-footer-left .dt-meta-trigger');
    await expect(providerBtn).toBeVisible();
    await providerBtn.click();

    // Select Claude Code (ready in test fixture)
    const claudeOpt = frame.locator('.dt-menu-item', { hasText: 'Claude Code' });
    await expect(claudeOpt).toBeVisible();
    await claudeOpt.click();

    await expect(providerBtn).toContainText('claude');

    // Now select Codex (installed but not_logged_in in test fixture) -> minimalist sign-in card (no redundant harness tabs!)
    await providerBtn.click();
    await frame.locator('.dt-menu-item', { hasText: 'Codex' }).click();

    const onboarding = frame.locator('.dt-onb-card');
    await expect(onboarding).toBeVisible();
    await expect(onboarding).toContainText('Sign in to Codex');
    await expect(onboarding).toContainText('codex login');
    await expect(onboarding).toContainText('Waiting for sign-in');
    await expect(onboarding.locator('.dt-onb-tabs')).toHaveCount(0);
    await expect(onboarding).not.toContainText('ACP adapter');

    // Click the top-right × button to return smoothly to the ready harness
    await onboarding.locator('button[aria-label="Close setup"]').click();
    await expect(onboarding).toBeHidden();
    await expect(frame.locator('.dt-composer-editor')).toBeVisible();

    // Chat works seamlessly on Claude provider
    await sendChatMessage(frame, 'Hello Claude ACP');
    await expect(frame.locator('.dt-msg-assistant').last()).toContainText('Hello Claude ACP');
  });

  test('displays large first-run harness picker, returns on ×, and auto-recovers via 2s polling', async ({
    page,
  }) => {
    let claudeReady = false;

    await page.route('**/__vibeness-web/api/providers*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          recommendedId: 'claude',
          preferredProviderId: null,
          providers: [
            {
              id: 'claude',
              name: 'Claude Code',
              subtitle: 'claude-agent-acp',
              health: claudeReady ? 'ready' : 'not_logged_in',
              installed: true,
              loggedIn: claudeReady,
              adapterInstalled: false,
              accountLabel: claudeReady ? 'dev@claude.ai · max' : undefined,
              installCommand: 'curl -fsSL https://claude.ai/install.sh | bash',
              loginCommand: 'claude auth login',
              docsUrl: 'https://docs.anthropic.com/en/docs/claude-code',
            },
            {
              id: 'agy',
              name: 'Antigravity',
              subtitle: 'agy acp',
              health: 'not_installed',
              installed: false,
              loggedIn: false,
              installCommand: 'npm install -g @google/antigravity',
              loginCommand: 'agy',
              docsUrl: 'https://antigravity.google',
            },
          ],
        }),
      });
    });

    const { frame } = await openWebDevtoolsPanel(page);

    // 1. First-run shows large "Choose your harness" picker
    const picker = frame.locator('.dt-picker-stage');
    await expect(picker).toBeVisible();
    await expect(picker).toContainText('Choose your harness');
    await expect(picker.locator('.dt-picker-card')).toHaveCount(2);

    // 2. Click Claude Code (not logged in) -> enters setup card
    await picker.locator('.dt-picker-card', { hasText: 'Claude Code' }).click();
    const onboarding = frame.locator('.dt-onb-card');
    await expect(onboarding).toBeVisible();
    await expect(onboarding).toContainText('Sign in to Claude Code');
    await expect(onboarding).toContainText('claude auth login');

    // 3. Click × -> returns to first-run picker
    await onboarding.locator('button[aria-label="Close setup"]').click();
    await expect(picker).toBeVisible();

    // 4. Pick Claude Code again and simulate sign-in -> 2s polling auto-enters chat
    await picker.locator('.dt-picker-card', { hasText: 'Claude Code' }).click();
    await expect(onboarding).toBeVisible();
    claudeReady = true;
    await expect(onboarding).toBeHidden({ timeout: 6_000 });
    await expect(frame.locator('.dt-welcome-heading')).toBeVisible();
  });
});
