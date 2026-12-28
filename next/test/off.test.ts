import { afterAll, beforeAll, expect, test } from 'bun:test';
import path from 'node:path';
import { chromium, webkit, type Browser } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { accept, drop, infoOf, startCore, temp, until, writeFeature } from './help.ts';

const SHOTS = process.env.SHOTS;
let folder: string;
let release: string;
const browsers: Browser[] = [];
beforeAll(async () => {
  release = await buildRelease(path.join((folder = temp()), 'r'), '1');
  browsers.push(await chromium.launch(), await webkit.launch());
}, 30_000);
afterAll(async () => {
  for (const b of browsers) await b.close();
  drop(folder);
});

for (const [at, name] of ['Chromium', 'WebKit'].entries())
  test(`a right click turns off the feature that something is from, in ${name}`, async () => {
    const home = path.join(folder, name);
    writeFeature(path.join(home, 'user-features'), 'ann--sign', {
      'ui.tsx': `import { AboveComposer, Banner, feature, TopAction } from '@vibeness/sdk/window'; export default feature((v) => {
        v.add(AboveComposer, () => <p>The sign of Ann <a href="https://example.com">link</a></p>);
        v.add(Banner, () => { throw new Error('broken'); });
        v.add(TopAction, { title: 'Ann', icon: () => <i>A</i>, run: () => {} }, { name: 'a' });
      });`,
    }, { name: 'Sign of Ann' });
    const { owner, url, stop, say } = await startCore({ release, home });
    await accept(owner, 'ann--sign');
    await say('hello');
    const page = await browsers[at]!.newPage({ viewport: { width: 1100, height: 720 } });
    page.setDefaultTimeout(4_000);
    const problems: string[] = [];
    page.on('pageerror', (e) => !e.message.includes('broken') && problems.push(e.message));
    await page.goto(`${url}/#owner`);
    const isOn = async (id: string) => (await infoOf(owner, id))!.on;
    const sign = page.getByText('The sign of Ann');
    const menu = page.getByRole('menu', { name: 'Sign of Ann' });

    // What came with it, a button in the bar, and what is left of something broken.
    await page.getByRole('button', { name: 'idle hello' }).click();
    for (const it of [sign, page.getByRole('button', { name: 'Ann', exact: true }), page.getByRole('alert').getByText('broken')]) {
      await it.first().click({ button: 'right' });
      await menu.waitFor();
      await page.keyboard.press('Escape');
      expect(await menu.count()).toBe(0);
    }
    await sign.click({ button: 'right', position: { x: 5, y: 5 } });
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `off-${name}-menu.png`) });
    await page.keyboard.press('Enter');
    await page.getByRole('status').getByText('“Sign of Ann” is off').waitFor();
    await sign.waitFor({ state: 'detached' });
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `off-${name}-done.png`) });
    expect(await isOn('ann--sign')).toBe(false);
    await page.getByRole('button', { name: 'Undo' }).click();
    await sign.waitFor();
    expect(await isOn('ann--sign')).toBe(true);

    // The menu of the system stays where it does more, and the window keeps what it needs.
    const own = async (it: ReturnType<typeof page.locator>) => {
      await it.first().evaluate((e) => {
        (window as any).kept = null;
        document.addEventListener('contextmenu', (m) => setTimeout(() => ((window as any).kept = !m.defaultPrevented)), { once: true, capture: true });
        e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 9, clientY: 9 }));
      });
      await until('the click', () => page.evaluate(() => (window as any).kept !== null));
      return page.evaluate(() => (window as any).kept as boolean);
    };
    expect(await own(page.getByRole('link', { name: 'link' }))).toBe(true);
    expect(await own(page.getByLabel('Message', { exact: true }))).toBe(true);
    expect(await own(page.getByRole('log'))).toBe(true);
    expect(await own(sign)).toBe(false);
    await page.mouse.click(600, 300);
    // Selected words are meant to be copied.
    await sign.dblclick({ position: { x: 5, y: 5 } });
    await sign.click({ button: 'right', position: { x: 5, y: 5 } });
    expect(await menu.count()).toBe(0);
    await page.keyboard.press('Escape');
    await page.mouse.click(600, 300);

    // A line of the settings, whose page is open: the window goes on without it.
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const nav = page.getByRole('navigation', { name: 'Settings' });
    await nav.getByRole('button', { name: 'Design System' }).click();
    await nav.getByRole('button', { name: 'Design System' }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Turn off “Design System”' }).click();
    await nav.getByRole('button', { name: 'Design System' }).waitFor({ state: 'detached' });
    await page.getByLabel('Message', { exact: true }).waitFor();
    expect(await isOn('look')).toBe(false);
    // Features itself cannot be turned off, or nobody could turn it on again.
    await page.getByRole('button', { name: 'Undo' }).click();
    // The page was open, and is again.
    await nav.getByRole('button', { name: 'Features' }).click({ button: 'right' });
    await page.waitForTimeout(100);
    expect(await page.getByRole('menuitem').count()).toBe(0);
    // Chats have a menu of their own.
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'idle hello' }).click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Rename/ }).waitFor();
    expect(await page.locator('.desk-off-menu').count()).toBe(0);
    expect(problems).toEqual([]);
    await page.close();
    await stop();
  }, 30_000);
