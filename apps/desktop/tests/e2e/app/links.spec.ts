import path from 'node:path';
import { DESKTOP_ROOT } from '@vibeness/testkit';
import { expect, test } from '../fixtures';

test('links ask for a new window, which the shell opens in the browser', async ({ app, core }) => {
  const { page } = app;
  await page.addInitScript({ path: path.join(DESKTOP_ROOT, 'src-tauri/src/links.js') });
  await page.addInitScript(() => {
    Object.assign(window, { opened: [] });
    window.open = (url) => ((window as unknown as { opened: unknown[] }).opened.push(url), null);
  });
  await app.reload();
  await expect(app.threads.first()).toBeVisible();
  const click = (html: string) =>
    page.evaluate((markup) => {
      const box = document.body.appendChild(document.createElement('div'));
      box.innerHTML = markup;
      box.querySelector<HTMLElement>('b, a')!.click();
      return (window as unknown as { opened: string[] }).opened.splice(0);
    }, html);
  expect(await click('<a href="https://example.com/a?b=c"><b>x</b></a>')).toEqual(['https://example.com/a?b=c']);
  expect(await click('<a href="http://localhost:3000/">x</a>')).toEqual(['http://localhost:3000/']);
  expect(await click('<a href="mailto:a@b.test">x</a>')).toEqual(['mailto:a@b.test']);
  // A file is no page: the app stays.
  expect(await click('<a href="src/cart.ts">x</a>')).toEqual([]);
  expect(await click('<a href="#part">x</a>')).toEqual([]);
  await page.waitForTimeout(300);
  expect(new URL(page.url()).origin).toBe(new URL(core.url).origin);
  await expect(app.threads.first()).toBeVisible();
});
