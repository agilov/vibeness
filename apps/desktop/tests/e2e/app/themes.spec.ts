import type { Page } from '@playwright/test';
import { THEMES as CHOICES } from '@vibeness/ui/theme';
import { expect, test, type VibenessApp } from '../fixtures';
import { WALKS } from '../screens';

const THEMES = CHOICES.map((t) => t.id);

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

async function chooseTheme(app: VibenessApp, name: string) {
  await app.customize('Design System');
  await app.page.locator('.vn-theme-option', { hasText: name }).click();
  await expect(app.page.getByRole('radio', { name })).toBeChecked();
}

test('one theme for the whole app', async ({ app }) => {
  const { page } = app;
  expect(await theme(app)).toBe('vibeness');
  await app.customize('Design System');
  await expect(page.getByText('Crosshair lines')).toBeVisible();
  for (const { id, label } of CHOICES.slice(1)) {
    await page.locator('.vn-theme-option', { hasText: label }).click();
    expect(await theme(app)).toBe(id);
    // These settings are of the Vibeness theme only.
    await expect(page.getByText('Crosshair lines')).toBeHidden();
  }
  await page.getByRole('button', { name: 'Reset' }).click();
  expect(await theme(app)).toBe('vibeness');
});

test.describe('with chats of every harness', () => {
  test.use({ scenario: 'mixed' });

  test('the theme does not follow the harness', async ({ app }) => {
    await chooseTheme(app, 'Codex');
    await app.page.getByRole('button', { name: 'Chats', exact: true }).click();
    for (const [title, answer] of [
      ['Round the checkout total', 'needs tests'],
      ['Discount code field', '12 tests'],
      ['Why is search slow?', 'Wait 150 ms'],
    ]) {
      await app.thread(title).click();
      await expect(app.replies.last()).toContainText(answer);
      expect(await theme(app)).toBe('codex');
    }
    await app.reload();
    await expect(app.threads.first()).toBeVisible();
    expect(await theme(app)).toBe('codex');
  });
});

test('colours do not fade when the theme changes', async ({ app }) => {
  await app.customize('Design System');
  const running = await app.page.evaluate(() => {
    document.querySelectorAll<HTMLElement>('.vn-theme-option')[1].click();
    return new Promise<number>((resolve) =>
      requestAnimationFrame(() =>
        resolve(document.getAnimations().filter((a) => a instanceof CSSTransition && /color|shadow/.test(a.transitionProperty)).length),
      ),
    );
  });
  expect(await theme(app)).toBe('claude');
  expect(running).toBe(0);
  await expect(app.page.locator('html')).not.toHaveAttribute('data-switching');
});

test('the open terminal takes the colours of the theme', async ({ app }) => {
  const { page } = app;
  await app.openPanel('Terminal');
  await expect(app.terminal.locator('.xterm-rows')).toContainText('$');
  const background = () =>
    app.terminal.locator('.xterm-scrollable-element').evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect.poll(background).toBe('rgb(11, 11, 16)');
  await chooseTheme(app, 'Claude');
  await expect(app.terminal).toBeHidden();
  await page.getByRole('button', { name: 'Chats', exact: true }).click();
  await app.openPanel('Terminal');
  await expect.poll(background).toBe('rgb(15, 15, 15)');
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
