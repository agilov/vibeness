import type { Page } from '@playwright/test';
import { HARNESS_THEMES } from '@vibeness/ui/theme';
import { expect, test, type VibenessApp } from '../fixtures';
import { WALKS } from '../screens';

const THEMES = ['vibeness', ...Object.values(HARNESS_THEMES).filter((id) => id !== undefined)];

/**
 * Every element whose box differs from the first theme. All themes are measured in one task of the
 * page, so nothing else can change in between, such as an answer that grows.
 */
function moved(page: Page) {
  return page.evaluate((themes) => {
    const root = document.documentElement;
    const before = { theme: root.dataset.theme, mode: root.dataset.mode };
    // Answers are left out: their font may differ, so their text wraps elsewhere.
    const elements = [...document.querySelectorAll('body *')].filter((el) => !el.closest('.xterm, .dt-markdown'));
    // Spinners never stand still.
    const still = document.head.appendChild(document.createElement('style'));
    still.textContent = '*, *::before, *::after { animation: none !important; transition: none !important }';
    const measure = () =>
      elements.map((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        const px = (...values: number[]) => values.map((v) => v.toFixed(2)).join(' ');
        return { font: getComputedStyle(el).fontFamily, rows: px(y, height), columns: px(x, width) };
      });
    const problems: string[] = [];
    let expected: ReturnType<typeof measure> | null = null;
    for (const theme of themes) {
      for (const mode of ['dark', 'light']) {
        Object.assign(root.dataset, { theme, mode });
        const actual = measure();
        expected ??= actual;
        elements.forEach((el, i) => {
          const [was, is] = [expected![i], actual[i]];
          // A heading in the font of the theme has letters of another width, but not another height.
          if (is.rows !== was.rows || (is.font === was.font && is.columns !== was.columns)) {
            problems.push(`${theme}, ${mode}: ${el.tagName.toLowerCase()}.${el.getAttribute('class')} ${was.rows}, ${was.columns} → ${is.rows}, ${is.columns}`);
          }
        });
      }
    }
    still.remove();
    Object.assign(root.dataset, before);
    return { problems, measured: elements.length };
  }, THEMES);
}

test.describe('no pixel moves when the theme changes', () => {
  for (const [name, { scenario, walk }] of Object.entries(WALKS)) {
    test.describe(name, () => {
      test.use({ scenario });

      test(name, async ({ app, core, world }) => {
        await walk({ app, core, world }, async (screen) => {
          const { problems, measured } = await moved(app.page);
          expect(measured).toBeGreaterThan(30);
          expect.soft(problems, screen).toEqual([]);
        });
      });
    });
  }
});

const theme = (app: VibenessApp) => app.page.locator('html').getAttribute('data-theme');

async function chooseClaudeStyle(app: VibenessApp) {
  const { page } = app;
  await app.newChat();
  await page.getByTitle(/^Harness: /).click();
  await page.getByRole('button', { name: 'Add or configure harness' }).click();
  await page.getByText('Claude Code style').click();
  await expect(page.getByRole('radio', { name: 'Claude Code style' })).toBeChecked();
}

async function pickHarness(app: VibenessApp, name: RegExp) {
  const option = app.page.getByRole('menu', { name: 'Select harness' }).getByRole('button', { name });
  // A new chat closes the menu when it finishes loading.
  await expect(async () => {
    if (!(await option.isVisible())) await app.page.getByTitle(/^Harness: /).click();
    await option.click({ timeout: 1_000 });
  }).toPass();
}

test('the window follows the harness of the chat', async ({ app }) => {
  const { page } = app;
  expect(await theme(app)).toBe('vibeness');
  await chooseClaudeStyle(app);
  expect(await theme(app)).toBe('claude');

  // At the start of a chat, with the harness.
  await app.newChat();
  await pickHarness(app, /^Codex/);
  expect(await theme(app)).toBe('vibeness');
  await app.send('Hello, Codex');
  await expect(app.replies.last()).toContainText('Hello, Codex');

  // Between chats, in the frame of the click.
  const themeAfterClick = (title: string) =>
    app.thread(title).evaluate(
      (el) =>
        new Promise((resolve) => {
          (el as HTMLElement).click();
          requestAnimationFrame(() => resolve(document.documentElement.dataset.theme));
        }),
    );
  await expect(app.thread('Hello, Codex')).toBeVisible();
  expect(await themeAfterClick('Explain the cart')).toBe('claude');
  await expect(app.replies.last()).toContainText('It sums');
  expect(await themeAfterClick('Hello, Codex')).toBe('vibeness');
  await expect(app.replies.last()).toContainText('Hello, Codex');
  expect(await themeAfterClick('Explain the cart')).toBe('claude');

  // Kept after a restart, and settings pages stay in the theme of the last chat.
  await app.reload();
  await app.thread('Explain the cart').click();
  await expect.poll(() => theme(app)).toBe('claude');
  await page.getByRole('button', { name: 'Customize' }).click();
  expect(await theme(app)).toBe('claude');
});

test('colours do not fade when the theme changes', async ({ app }) => {
  await chooseClaudeStyle(app);
  await app.newChat();
  await pickHarness(app, /^Codex/);
  await expect(app.page.locator('html')).not.toHaveAttribute('data-switching');
  const running = await app.page.evaluate(() => {
    document.querySelector<HTMLElement>('.vn-thread-item')!.click();
    return new Promise<number>((resolve) =>
      requestAnimationFrame(() =>
        resolve(document.getAnimations().filter((a) => a instanceof CSSTransition && /color|shadow/.test(a.transitionProperty)).length),
      ),
    );
  });
  expect(running).toBe(0);
  await expect(app.page.locator('html')).not.toHaveAttribute('data-switching');
});

test('the open terminal takes the colours of the theme', async ({ app }) => {
  const { page } = app;
  await chooseClaudeStyle(app);
  await app.thread('Explain the cart').click();
  await page.getByRole('button', { name: 'Toggle terminal' }).click();
  await expect(app.terminal.locator('.xterm-rows')).toContainText('$');
  const background = () =>
    app.terminal.locator('.xterm-scrollable-element').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await background()).toBe('rgb(15, 15, 15)');
  await app.newChat();
  await pickHarness(app, /^Codex/);
  await expect.poll(background).toBe('rgb(11, 11, 16)');
});

test('light and dark keep their own surface', async ({ app }) => {
  const { page } = app;
  await app.customize('Design System');
  const canvas = () => page.locator('body').evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.getByRole('button', { name: 'Slate' }).click();
  expect(await canvas()).toBe('rgb(18, 22, 31)');
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await page.getByRole('button', { name: 'Snow' }).click();
  expect(await canvas()).toBe('rgb(255, 255, 255)');
  await page.getByRole('button', { name: 'Dark', exact: true }).click();
  expect(await canvas()).toBe('rgb(18, 22, 31)');
  await page.getByRole('button', { name: 'Reset' }).click();
  expect(await canvas()).toBe('rgb(20, 20, 25)');
});
