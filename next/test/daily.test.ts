/** A day in the window, as a review by use has found it wanting. In WebKit, too, where it is installed: the desktop's window is one. */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chromium, webkit, type Browser, type Page } from 'playwright';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { statusOf } from '../src/base/chat.ts';
import { AGENT, chatOf, drop, linesOf, releases, startCore, temp, until } from './help.ts';

const SHOTS = process.env.SHOTS;
let folder: string;
let release: string;
beforeAll(async () => void ({ one: release } = await releases((folder = temp()))), 20_000);
afterAll(() => drop(folder));

for (const kind of [chromium, webkit].filter((k) => existsSync(k.executablePath()))) {
  const name = kind.name();
  const home = () => path.join(folder, name);
  let browser: Browser;
  let running: Awaited<ReturnType<typeof startCore>>;
  beforeAll(async () => {
    running = await startCore({ release, home: home(), agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'] } });
    browser = await kind.launch();
  }, 20_000);
  afterAll(async () => {
    await browser.close();
    await running.stop();
  });
  const open = async (size = { width: 1200, height: 760 }) => {
    const context = await browser.newContext({ viewport: size });
    const page = await context.newPage();
    page.setDefaultTimeout(4_000);
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    await page.goto(`${running.url}/#owner`);
    const field = page.getByRole('textbox', { name: 'Message' });
    await field.waitFor();
    return { page, context, problems, field, feed: page.getByRole('log'), openChat: (title: string) => page.getByRole('button', { name: `idle ${title}`, exact: true }).click() };
  };
  const shot = (page: Page, what: string) => SHOTS && page.screenshot({ path: path.join(SHOTS, `daily-${name}-${what}.png`) });
  const chats = async () => (await running.owner.states())['base.chats'] as Array<{ id: string; title: string }>;

  test(`${name}: drafts stay with their chat, profile and window`, async () => {
    const work = await running.owner.call<string>('profiles.add', { name: `Work ${name}` });
    await running.say('AAA');
    await running.say('BBB');
    const { page, context, field, problems, openChat } = await open();
    await openChat('AAA');
    await field.fill('for AAA');
    await openChat('BBB');
    await field.fill('for BBB');
    // Another window, in another chat.
    const other = await context.newPage();
    await other.goto(`${running.url}/#owner`);
    await other.getByRole('button', { name: 'New chat' }).first().click();
    await other.getByRole('textbox', { name: 'Message' }).fill('private words');
    await page.reload();
    await field.getByText('for BBB').waitFor();
    await openChat('AAA');
    await field.getByText('for AAA').waitFor();
    await other.getByRole('group', { name: 'Profile' }).getByRole('combobox').click();
    await other.getByRole('option', { name: `Work ${name}` }).click();
    await until('the other profile', async () => (await other.getByRole('textbox', { name: 'Message' }).innerText()) === '');
    // The feature with the field is replaced while somebody is typing.
    await field.click();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await running.owner.call('features.customize', { id: 'composer' });
    await Bun.sleep(300);
    await field.getByText('for AAA').waitFor();
    await openChat('BBB');
    await field.getByText('for BBB').waitFor();
    await openChat('AAA');
    await field.getByText('for AAA').waitFor();
    await page.keyboard.type('the ');
    expect(await field.innerText()).toBe('for the AAA');
    await running.owner.call('features.restore', { id: 'composer' });
    expect(problems).toEqual([]);
    expect(work).toBeTruthy();
    await context.close();
  }, 30_000);

  test(`${name}: what cannot be sent goes back to its chat; two quick messages are one chat`, async () => {
    const { page, context, field, problems, openChat } = await open();
    await openChat('AAA');
    await field.fill('meant for AAA');
    let refuse = true;
    await page.route('**/call', async (route) => {
      if (refuse && route.request().postData()?.includes('meant for AAA')) {
        await Bun.sleep(300);
        return route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"not now"}' });
      }
      return route.continue();
    });
    await page.keyboard.press('Enter');
    await openChat('BBB');
    await Bun.sleep(500);
    expect(await field.innerText()).toBe('');
    expect(await page.getByText('not now').count()).toBe(0);
    await openChat('AAA');
    await field.getByText('meant for AAA').waitFor();
    await page.getByRole('alert').getByText('not now').waitFor();
    refuse = false;
    await field.fill('');

    const before = (await chats()).length;
    await page.getByRole('button', { name: 'New chat' }).first().click();
    await field.click();
    await page.keyboard.type('quick one');
    await page.keyboard.press('Enter');
    await page.keyboard.type('quick two');
    await page.keyboard.press('Enter');
    await page.keyboard.type('and a draft');
    await until('the chat', async () => (await chats()).length > before);
    const [newest] = await chats();
    await until('both', () => chatOf(home(), newest!.id).messages.filter((m) => m.role === 'user').length === 2 && statusOf(chatOf(home(), newest!.id)) === 'idle');
    expect((await chats()).length).toBe(before + 1);
    expect(chatOf(home(), newest!.id).messages.filter((m) => m.role === 'user').map((m) => (m.parts[0] as any).text)).toEqual(['quick one', 'quick two']);
    expect(await field.innerText()).toBe('and a draft');
    expect(problems).toEqual([]);
    await context.close();
  }, 30_000);

  test(`${name}: undoing, letters of another alphabet, and words of another input`, async () => {
    const { page, context, field, problems } = await open();
    await page.getByRole('button', { name: 'New chat' }).first().click();
    await field.fill('');
    await field.click();
    await page.keyboard.type('привет ');
    const paste = (text: string) =>
      field.evaluate((at, value) => {
        const data = new DataTransfer();
        data.setData('text/plain', value);
        at.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      }, text);
    // WebKit does not let a script fill the clipboard of an event.
    if (name === 'chromium') {
      await paste('PASTED');
      expect(await field.innerText()).toBe('привет PASTED');
      await page.keyboard.press('ControlOrMeta+z');
      expect((await field.innerText()).trim()).toBe('привет');
      await page.keyboard.press('ControlOrMeta+Shift+z');
      expect(await field.innerText()).toBe('привет PASTED');
      await paste(`\n${'line\n'.repeat(60)}the end`);
      expect(await field.evaluate((at) => at.scrollTop + at.clientHeight >= at.scrollHeight - 12)).toBe(true);
    }
    const key = (init: object) => page.evaluate((all) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...all })), init);
    const mod = await page.evaluate(() => (/Mac/.test(navigator.platform) ? { metaKey: true } : { ctrlKey: true }));
    await key({ key: 'л', code: 'KeyK', ...mod });
    await page.getByRole('textbox', { name: 'Search' }).waitFor();
    await key({ key: 'л', code: 'KeyK', ...mod });
    await field.waitFor();
    // Enter that ends a word is not the end of the message.
    const before = (await chats()).length;
    await field.fill('にほん');
    await field.focus();
    await key({ key: 'Enter', code: 'Enter', keyCode: 229 });
    await Bun.sleep(200);
    expect(await chats()).toHaveLength(before);
    await field.fill('');
    expect(problems).toEqual([]);
    await context.close();
  }, 30_000);

  test(`${name}: reading while the agent writes`, async () => {
    const { id } = await running.say('to read');
    for (let i = 0; i < 12; i++) await running.say(`message ${i}`, id);
    const { page, context, field, feed, problems, openChat } = await open();
    await openChat('to read');
    await feed.getByText('message 11 (').waitFor();
    await field.fill('count 3000 3');
    await page.keyboard.press('Enter');
    await feed.getByText(/^1 2 3 /).waitFor();
    const from = () => feed.evaluate((at) => at.scrollHeight - at.clientHeight - at.scrollTop);
    await until('the end', async () => (await from()) < 3);
    await feed.hover();
    for (let i = 0; i < 30; i++) {
      await page.mouse.wheel(0, -6);
      await Bun.sleep(12);
    }
    await Bun.sleep(200);
    expect(await from()).toBeGreaterThan(120);
    // The place stays, whatever comes.
    const reading = feed.locator('article').filter({ hasText: /^message 9$/ });
    await reading.evaluate((at) => at.scrollIntoView({ block: 'start' }));
    await Bun.sleep(100);
    const top = async () => Math.round((await reading.boundingBox())!.y);
    const before = await top();
    await Bun.sleep(500);
    expect(Math.abs((await top()) - before)).toBeLessThan(3);
    // Whoever sends something wants to see what comes of it.
    await field.fill('stop now');
    await page.keyboard.press('ControlOrMeta+Enter');
    await feed.getByText('stop now (').waitFor();
    await until('the end again', async () => (await from()) < 3);
    expect(problems).toEqual([]);
    await context.close();
  }, 30_000);

  test(`${name}: more and more messages do not take away the one that is being read`, async () => {
    const { id } = await running.say('long one');
    for (let i = 0; i < 9; i++) await running.say(`word ${i}`, id);
    const { page, context, feed, openChat } = await open({ width: 1000, height: 420 });
    await openChat('long one');
    const reading = feed.locator('article').filter({ hasText: /^word 3$/ });
    await reading.waitFor();
    await feed.hover();
    await page.mouse.wheel(0, -100);
    await reading.evaluate((at) => at.scrollIntoView({ block: 'center' }));
    await Bun.sleep(100);
    for (let i = 0; i < 8; i++) await running.say(`later ${i}`, id);
    await Bun.sleep(200);
    expect(await reading.isVisible()).toBe(true);
    await context.close();
  }, 30_000);

  test(`${name}: one click removes a chat, and one brings it back`, async () => {
    const { id } = await running.say('dear chat');
    const { page, context, feed, problems } = await open();
    await page.getByRole('button', { name: 'idle dear chat' }).hover();
    await page.getByRole('button', { name: 'Remove dear chat' }).click();
    await page.getByRole('button', { name: 'idle dear chat' }).waitFor({ state: 'detached' });
    await page.getByRole('status').getByRole('button', { name: 'Undo' }).click();
    await feed.getByText('dear chat (1)').waitFor();
    expect((await running.say('again', id)).answer).toContain('again');
    expect(linesOf(home(), id).map((l) => l.n)).toEqual(linesOf(home(), id).map((_, i) => i + 1));
    for (const wrong of ['nobody', '../secrets', id]) await expect(running.owner.call('chats.restore', { chat: wrong })).rejects.toThrow('cannot be brought back');
    expect(problems).toEqual([]);
    await context.close();
  }, 30_000);

  test(`${name}: the frame with the keyboard, in a narrow window, and in another look`, async () => {
    const { page, context, field, problems, openChat } = await open();
    await openChat('AAA');
    await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'textbox' && document.querySelector('[role=log] article'));
    await page.locator('.choices').getByRole('button', { name: /^Model/ }).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('menu', { name: 'Model' }).waitFor();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    expect(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '')).toMatch(/^Model/);
    // Search with the keys alone.
    await page.getByRole('button', { name: 'Search' }).click();
    await page.keyboard.type('BBB');
    await page.locator('.search li').nth(0).waitFor();
    await page.keyboard.press('Enter');
    await page.locator('.desk-main > header').getByText('BBB').waitFor();
    await page.getByRole('button', { name: 'Features' }).click();
    await page.keyboard.press('Escape');
    await field.waitFor();
    // A page outlives a reload.
    await page.getByRole('button', { name: 'Look' }).click();
    await page.reload();
    await page.getByRole('radio', { name: 'Light' }).click();
    await page.getByRole('radio', { name: 'Claude' }).click();
    expect(await page.evaluate(() => ({ ...document.documentElement.dataset }))).toMatchObject({ mode: 'light', theme: 'claude' });
    await shot(page, 'look');
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Fold the sidebar' }).click();
    expect(await page.locator('.side').isVisible()).toBe(false);
    await page.getByRole('button', { name: 'Show the sidebar' }).click();
    await page.getByRole('separator', { name: 'Width of the sidebar' }).focus();
    const width = () => page.locator('.desk-side').evaluate((at) => at.getBoundingClientRect().width);
    const before = await width();
    await page.keyboard.press('ArrowRight');
    expect(await width()).toBe(before + 20);
    await page.setViewportSize({ width: 700, height: 600 });
    await page.getByRole('button', { name: 'Notes' }).click();
    expect(await field.evaluate((at) => at.getBoundingClientRect().width)).toBeGreaterThan(250);
    await shot(page, 'narrow');
    expect(problems).toEqual([]);
    await context.close();
  }, 30_000);

  test(`${name}: headings, wide tables and long words of an answer`, async () => {
    const wide = `# Heading\n\n| ${'column | '.repeat(14)}\n| ${'--- | '.repeat(14)}\n| ${'wide-value-here | '.repeat(14)}\n\n\`${'x'.repeat(300)}\` ${'y'.repeat(300)}`;
    const { id } = await running.say(wide);
    const { page, context, feed, problems } = await open();
    await page.locator('.side').getByText('# Heading').first().click();
    const heading = feed.locator('.dt-markdown h1');
    await heading.waitFor();
    expect(await heading.evaluate((at) => getComputedStyle(at).textAlign)).not.toBe('center');
    expect(await feed.locator('.dt-table').evaluate((at) => at.scrollWidth > at.clientWidth + 100 && at.getBoundingClientRect().width < 760)).toBe(true);
    expect(await feed.evaluate((at) => at.scrollWidth <= at.clientWidth)).toBe(true);
    await shot(page, 'answer');
    expect(id).toBeTruthy();
    expect(problems).toEqual([]);
    await context.close();
  }, 30_000);
}
