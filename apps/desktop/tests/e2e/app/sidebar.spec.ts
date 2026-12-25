import type { Locator, Page } from '@playwright/test';
import { expect, test, VibenessApp } from '../fixtures';

const rows = (page: Page) => page.getByRole('treeitem');
const group = (page: Page, name: string) => page.locator('.vn-group-item', { hasText: name });
const menu = (page: Page) => page.locator('.vn-thread-menu');

/** The sidebar as text: a tab per level, `*` for pinned. */
const tree = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[role=tree]')].flatMap((t) =>
      [...t.querySelectorAll('[role=treeitem]')].map(
        (r) => `${t.ariaLabel === 'Pinned' ? '*' : ''}${'>'.repeat(Number(r.ariaLevel) - 1)}${r.querySelector('.vn-thread-title')?.textContent}`,
      ),
    ),
  );
const pick = async (page: Page, row: Locator, ...names: string[]) => {
  await row.click({ button: 'right' });
  for (const name of names) await menu(page).getByRole('button', { name, exact: true }).click();
};
const makeGroup = async (page: Page, name: string) => {
  await page.getByRole('button', { name: 'New group', exact: true }).click();
  await page.getByRole('textbox', { name: 'Name' }).fill(name);
  await page.keyboard.press('Enter');
  await expect(group(page, name)).toBeVisible();
};
/** `part`: how far down the target the pointer goes, from 0 to 1. */
const dragTo = async (page: Page, from: Locator, to: Locator, part: number, opts: { x?: number; drop?: boolean } = {}) => {
  const a = (await from.boundingBox())!;
  await page.mouse.move(a.x + 40, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 50, a.y + a.height / 2 + 8, { steps: 3 });
  const b = (await to.boundingBox())!;
  await page.mouse.move(b.x + (opts.x ?? 20), b.y + b.height * part, { steps: 6 });
  await page.waitForTimeout(60);
  if (opts.drop !== false) await page.mouse.up();
};

test.describe('with chats of several kinds', () => {
  test.use({ scenario: 'mixed' });

  test('groups by dragging, no deeper than three, kept after a restart', async ({ app, core, launch }) => {
    const { page } = app;
    const chat = (n: string) => app.thread(n);
    const start = await tree(page);
    expect(start.length).toBeGreaterThan(5);

    // A chat to another place.
    await dragTo(page, chat('Cart tests'), rows(page).first(), 0.1);
    await expect.poll(() => tree(page)).toEqual(['Cart tests', ...start.filter((t) => t !== 'Cart tests')]);
    // Dragging was no click.
    await expect(app.thread('Cart tests')).toHaveAttribute('data-active', 'false');

    await makeGroup(page, 'C');
    await makeGroup(page, 'B');
    await makeGroup(page, 'A');
    expect((await tree(page)).slice(0, 4)).toEqual(['A', 'B', 'C', 'Cart tests']);
    // Into an open, empty group: right below its line, to the right.
    await dragTo(page, group(page, 'B'), group(page, 'A'), 0.9, { x: 40 });
    await dragTo(page, group(page, 'C'), group(page, 'B'), 0.9, { x: 60 });
    await dragTo(page, chat('Cart tests'), group(page, 'C'), 0.9, { x: 80 });
    await expect.poll(async () => (await tree(page)).slice(0, 4)).toEqual(['A', '>B', '>>C', '>>>Cart tests']);

    // A fourth level is not offered: the group lands beside it.
    await makeGroup(page, 'D');
    await dragTo(page, group(page, 'D'), group(page, 'C'), 0.9, { x: 120 });
    await expect.poll(async () => (await tree(page)).filter((t) => /^>*D$/.test(t))).not.toEqual(['>>>D']);

    const before = await tree(page);
    await core.stop();
    await app.open((await launch()).url);
    await expect.poll(() => tree(page)).toEqual(before);
  });

  test('a folded group takes a chat, says what goes on in it, and gives its chats back', async ({ app }) => {
    const { page } = app;
    await makeGroup(page, 'Work');
    await group(page, 'Work').click();
    await expect(group(page, 'Work')).toHaveAttribute('aria-expanded', 'false');
    await dragTo(page, app.thread('Cart tests'), group(page, 'Work'), 0.5);
    await expect(app.thread('Cart tests')).toHaveCount(0);
    await group(page, 'Work').click();
    await expect(app.thread('Cart tests')).toHaveAttribute('aria-level', '2');

    // It opens for a moment while something is held over it, and folds again after Escape.
    await group(page, 'Work').click();
    await dragTo(page, app.thread('Refund emails'), group(page, 'Work'), 0.5, { drop: false });
    await expect(app.thread('Cart tests')).toBeVisible();
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await expect(app.thread('Cart tests')).toHaveCount(0);
    await expect(app.thread('Refund emails')).toHaveAttribute('aria-level', '1');

    await pick(page, group(page, 'Work'), 'Delete group');
    await expect(group(page, 'Work')).toHaveCount(0);
    expect((await tree(page))[0]).toBe('Cart tests');
  });

  test('pinned ones are an area of their own', async ({ app }) => {
    const { page } = app;
    await makeGroup(page, 'Work');
    await pick(page, app.thread('Cart tests'), 'Move to…', 'Work');
    await expect(app.thread('Cart tests')).toHaveAttribute('aria-level', '2');
    await pick(page, app.thread('Refund emails'), 'Pin');
    await pick(page, app.thread('Cart tests'), 'Pin');
    await expect.poll(async () => (await tree(page)).slice(0, 3)).toEqual(['*Refund emails', '*Cart tests', 'Work']);

    // Among themselves, but not in or out.
    await dragTo(page, app.thread('Cart tests'), app.thread('Refund emails'), 0.1);
    await expect.poll(async () => (await tree(page)).slice(0, 2)).toEqual(['*Cart tests', '*Refund emails']);
    const fixed = await tree(page);
    await dragTo(page, app.thread('Dark mode for the shop'), app.thread('Refund emails'), 0.1);
    await dragTo(page, app.thread('Refund emails'), app.thread('Dark mode for the shop'), 0.5);
    await page.waitForTimeout(200);
    expect(await tree(page)).toEqual(fixed);

    await pick(page, app.thread('Cart tests'), 'Unpin');
    await expect(app.thread('Cart tests')).toHaveAttribute('aria-level', '2');
  });
});

test('nothing moves by itself: a chat that has finished is marked instead', async ({ app }) => {
  const { page } = app;
  const before = await tree(page);
  expect(before).toEqual(['Fix checkout total', 'Explain the cart']);
  await app.thread('Explain the cart').click();
  await expect(app.replies.last()).toContainText('It sums the item prices.');
  await app.send('[slow]');
  await expect(app.thread('Explain the cart')).toHaveAttribute('data-state', 'running');
  await app.thread('Fix checkout total').click();
  await expect(app.thread('Explain the cart')).toHaveAttribute('data-state', 'unread', { timeout: 15_000 });
  expect(await tree(page)).toEqual(before);
  await app.thread('Explain the cart').click();
  await expect(app.thread('Explain the cart')).not.toHaveAttribute('data-state');

  // A new chat comes to the top.
  await app.newChat();
  await app.send('Something new');
  await expect.poll(() => tree(page)).toEqual(['Something new', ...before]);
});

test('works with the keyboard alone, and shows in another window at once', async ({ app, core, browser }) => {
  const { page } = app;
  // With a connection pool of its own: a browser allows six per address, and every window keeps some open.
  const other = await browser.newContext();
  const second = new VibenessApp(await other.newPage());
  await second.open(core.url);
  await expect(second.threads).toHaveCount(2);
  await page.bringToFront();

  await app.thread('Fix checkout total').focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(() => tree(page)).toEqual(['Explain the cart', 'Fix checkout total']);
  await expect(app.thread('Fix checkout total')).toBeFocused();
  await expect.poll(() => tree(second.page)).toEqual(['Explain the cart', 'Fix checkout total']);

  await page.keyboard.press('Shift+F10');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(app.thread('Fix checkout total')).toBeFocused();
  await pick(page, app.thread('Fix checkout total'), 'Move to…', 'New group');
  await page.keyboard.type('Cart');
  await page.keyboard.press('Enter');
  await expect.poll(() => tree(page)).toEqual(['Explain the cart', 'Cart', '>Fix checkout total']);

  await group(page, 'Cart').focus();
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => tree(page)).toEqual(['Explain the cart', 'Cart']);
  await page.keyboard.press('F2');
  await page.keyboard.type('Basket');
  await page.keyboard.press('Enter');
  await expect.poll(() => tree(second.page)).toEqual(['Explain the cart', 'Basket']);
  await other.close();
  await group(page, 'Basket').focus();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Enter');
  await expect(app.replies.last()).toContainText('It sums the item prices.');
});
