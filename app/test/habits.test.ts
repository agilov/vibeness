import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { chromium, webkit, type Browser, type Locator, type Page } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { AGENT, chatOf, drop, openPanel, openSettings, pickProfile, repository, startCore, temp, until } from './help.ts';

// What an artificial user has stumbled over in a night. See docs/USER-TEST-2026-12-29.md.
const SHOTS = process.env.SHOTS;
let folder: string;
let release: string;
beforeAll(async () => {
  folder = temp();
  release = await buildRelease(path.join(folder, 'r'), '1');
}, 30_000);
afterAll(() => drop(folder));

/** Two clicks as a hand makes them: the window has the time to change between them. */
async function twice(page: Page, target: Locator) {
  const box = (await target.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down({ clickCount: 1 });
  await page.mouse.up({ clickCount: 1 });
  await page.waitForTimeout(150);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
}

for (const [name, kind] of [['webkit', webkit], ['chromium', chromium]] as const) {
  let browser: Browser;
  let running: Awaited<ReturnType<typeof startCore>>;
  const home = () => path.join(folder, name);
  const project = () => path.join(home(), 'shop');
  beforeAll(async () => {
    browser = await kind.launch();
    running = await startCore({ release, home: home(), agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config', '--commands', '40'] } });
    repository(project(), { 'README.md': 'hello\n' });
  }, 30_000);
  afterAll(async () => {
    await browser.close();
    await running.stop();
  });
  const open = async (width = 1280, height = 800) => {
    const page = await browser.newPage({ viewport: { width, height } });
    page.setDefaultTimeout(5_000);
    await page.addInitScript(() => {
      const w = window as any;
      delete w.webkitSpeechRecognition;
      w.SpeechRecognition = class { start() { w.listens = true; } stop() {} abort() {} };
    });
    await page.goto(`${running.url}/#owner`);
    const field = page.getByRole('textbox', { name: 'Message' });
    await field.waitFor();
    return { page, field, shot: (what: string) => SHOTS && page.screenshot({ path: path.join(SHOTS, `habits-${name}-${what}.png`) }) };
  };
  const chatIn = (title: string, at = project()) => running.owner.call<string>('chats.create', { folder: at, title });
  const openChat = (page: Page, title: string) => page.locator('[data-row]').filter({ hasText: title }).first().click();

  test(`${name}: a chosen folder stays when the agent or the model is changed`, async () => {
    await chatIn('In the shop');
    const { page } = await open();
    await page.keyboard.press('ControlOrMeta+n');
    const at = page.getByRole('button', { name: /^Folder:/ });
    await at.click();
    await page.getByRole('menuitem', { name: /shop/ }).first().click();
    await until('the folder', async () => (await at.innerText()).includes('shop'));
    await page.locator('.vn-harness-trigger').click();
    const other = page.getByRole('menuitemradio').filter({ hasNotText: 'Custom' }).first();
    await other.click();
    await until('the profile', async () => (await running.owner.states())['base.profiles'][0].agent !== undefined);
    await page.waitForTimeout(300);
    expect(await at.innerText()).toContain('shop');
    // Also after the window has been in another profile.
    const work = await running.owner.call<string>('profiles.add', { name: `Work ${name}` });
    await pickProfile(page, `Work ${name}`);
    await running.owner.call('chats.create', { folder: project(), title: 'At work' }, work);
    await at.click();
    await page.getByRole('menuitem', { name: /shop/ }).first().click();
    await until('the folder there', async () => (await at.innerText()).includes('shop'));
    await page.locator('.vn-harness-trigger').click();
    await other.click();
    await until('the profile there', async () => (await running.owner.states())['base.profiles'].find((p: any) => p.id === work).agent !== undefined);
    await page.waitForTimeout(300);
    expect(await at.innerText()).toContain('shop');
    await pickProfile(page, (await running.owner.states())['base.profiles'][0].name);
    // The folder of the profile still counts when it is changed itself.
    await running.owner.call('profiles.change', { id: 'default', folder: folder });
    await until('the new folder', async () => (await at.innerText()).includes(path.basename(folder)));
    await running.owner.call('profiles.change', { id: 'default', agent: 'base.custom', folder: home() });
    await page.close();
  }, 30_000);

  test(`${name}: what the agent asks for can be read, and while it waits it says so`, async () => {
    const { page, field, shot } = await open();
    const id = await chatIn('Asks');
    await openChat(page, 'Asks');
    const card = page.locator('.dt-perm-card');
    const ask = async (words: string) => {
      await field.fill(words);
      await field.press('Enter');
      await card.or(page.locator('.feed-plan')).waitFor();
    };
    const lines = () => card.locator('.feed-ask-change pre > span').evaluateAll((all) => all.map((e) => `${(e as HTMLElement).dataset.kind ?? ''}:${e.textContent}`));
    await ask(`permit codex ${path.join(project(), 'src/cart.ts')}`);
    await card.getByText('src/cart.ts', { exact: true }).waitFor();
    expect(await lines()).toEqual([':one', 'remove:two', 'add:2', ':three']);
    const says = page.locator('.dt-activity-label').last();
    expect(await says.innerText()).toBe('Waiting for your answer');
    await page.waitForTimeout(1_200);
    expect(await page.locator('.dt-activity-time').count()).toBe(0);
    await shot('codex');
    await card.getByRole('button', { name: 'Deny' }).click();
    // What was refused does not go on.
    await until('the next step', async () => (await says.innerText()) === 'Thinking…');
    await page.getByText('You said no').waitFor();

    await ask(`permit edit ${path.join(project(), 'a.ts')}`);
    expect(await lines()).toEqual([':let a = 1;', 'remove:let b = 2;', 'add:let b = 3;']);
    await card.getByText('replace_all: true').waitFor();
    await shot('edit');
    await card.getByRole('button', { name: 'Allow' }).click();
    await page.getByText('You said yes').waitFor();

    await ask('permit plan');
    const plan = page.getByRole('region', { name: 'Approve Plan' });
    await plan.getByRole('heading', { name: 'The plan' }).waitFor();
    expect(await plan.getByRole('listitem').allInnerTexts()).toEqual(['Look', 'Change']);
    await shot('plan');
    await plan.getByRole('button', { name: 'Deny' }).click();
    await plan.waitFor({ state: 'detached' });
    await until('the end', () => chatOf(home(), id).run?.working === false);

    await ask('permit command');
    expect(await card.locator('pre').innerText()).toBe('npm test\nnpm run lint');
    await card.getByText('Runs the tests').waitFor();
    await card.getByRole('button', { name: 'Deny' }).click();
    await page.close();
  }, 40_000);

  test(`${name}: in the application, a click on a notification leads to its chat`, async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.setDefaultTimeout(5_000);
    // What the shell gives every page.
    await page.addInitScript(() => {
      const w = window as any;
      w.told = [];
      w.__TAURI_INTERNALS__ = { invoke: async (command: string, args: object) => void w.told.push({ command, ...args }) };
    });
    await page.goto(`${running.url}/#owner`);
    await page.getByRole('textbox', { name: 'Message' }).waitFor();
    const id = await chatIn('Far away');
    await chatIn('In view');
    await openChat(page, 'In view');
    await running.owner.call('chats.send', { chat: id, text: 'count 3 100' });
    const [told] = await until('the shell is told', async () => {
      const all = (await page.evaluate(() => (window as any).told)) as Array<Record<string, string>>;
      return all.length > 0 ? all : null;
    });
    expect(told).toMatchObject({ command: 'notify', title: 'Far away', text: 'The answer is done', sound: null });
    await openSettings(page, 'Profiles');
    await page.evaluate((about) => {
      (window as any).vibenessClicked = about;
      dispatchEvent(new Event('vibeness:clicked'));
    }, told!.about);
    await page.getByText('1 2 3').waitFor();
    await page.close();
  }, 30_000);

  test(`${name}: the second click of two is not for what has come under the pointer`, async () => {
    const id = await chatIn('Short lived');
    const { page, field } = await open();
    await openChat(page, 'Short lived');
    await field.fill('hello');
    await twice(page, page.getByRole('button', { name: 'Send' }));
    await until('the answer', () => chatOf(home(), id).messages.length === 2);
    expect(await page.evaluate(() => (window as any).listens)).toBeUndefined();
    // On purpose it works, and so does a double click on one and the same thing.
    await page.waitForTimeout(600);
    await page.getByRole('button', { name: 'Dictate' }).click();
    expect(await page.evaluate(() => (window as any).listens)).toBe(true);
    await page.reload();
    const groups = async () => JSON.stringify((await running.owner.states())['sidebar.layout'].groups);
    const before = await groups();
    const row = page.locator('[data-row]').filter({ hasText: 'Short lived' }).first();
    await row.click({ button: 'right' });
    await page.getByRole('menuitem', { name: /Remove|Delete/ }).first().click();
    await twice(page, page.getByRole('status').getByRole('button', { name: 'Undo' }));
    await page.locator('[data-row]').filter({ hasText: 'Short lived' }).first().waitFor();
    await page.waitForTimeout(300);
    expect(await groups()).toBe(before);
    expect(await page.locator('.desk-side input').count()).toBe(0);
    await page.close();
  }, 30_000);

  test(`${name}: a second click alone, as after one that only woke the window, counts`, async () => {
    const { page } = await open();
    const box = (await page.getByRole('button', { name: 'Settings', exact: true }).boundingBox())!;
    await page.waitForTimeout(600);
    await page.mouse.move(box.x + 10, box.y + 10);
    await page.mouse.down({ clickCount: 2 });
    await page.mouse.up({ clickCount: 2 });
    await page.getByRole('navigation', { name: 'Settings' }).waitFor();
    await page.close();
  }, 20_000);

  test(`${name}: a chat without its folder can be read, and says so in place of the field`, async () => {
    const copy = path.join(home(), 'copy');
    mkdirSync(copy, { recursive: true });
    const id = await chatIn('In a copy', copy);
    await running.say('hello', id);
    const { page, field, shot } = await open();
    await openChat(page, 'In a copy');
    await field.waitFor();
    // What the agent wants to know is there as long as it asks.
    await running.owner.call('chats.send', { chat: id, text: 'ask' });
    await page.getByRole('button', { name: 'Allow' }).waitFor();
    rmSync(copy, { recursive: true });
    await page.waitForTimeout(2_500);
    await page.getByRole('button', { name: 'Allow' }).click();
    await page.getByText('The folder of this chat is gone, so it can only be read.').waitFor();
    expect(await field.count()).toBe(0);
    await openPanel(page, 'Terminal');
    await page.getByRole('alert').filter({ hasText: `The folder ${copy} is gone` }).waitFor();
    await shot('gone');
    // The next chat has its field, and it works.
    await openChat(page, 'In the shop');
    await field.fill('still here');
    await until('the draft', async () => (await field.innerText()) === 'still here');
    await field.fill('');
    await page.close();
  }, 30_000);

  test(`${name}: in a narrow window the chat has its place beside a panel`, async () => {
    for (const width of [620, 900, 961, 1000]) {
      const { page, field, shot } = await open(width, 700);
      // The widest sidebar there is.
      if (width === 961) for (let i = 0; i < 12; i++) await page.getByRole('separator', { name: 'Width of the sidebar' }).press('ArrowRight');
      await openChat(page, 'Asks');
      await openPanel(page, 'Notes');
      await page.locator('.desk-panel').waitFor();
      await shot(`narrow-${width}`);
      const [chat, panel, box] = [await page.locator('.desk-chat').boundingBox(), await page.locator('.desk-panel').boundingBox(), await field.boundingBox()];
      expect(chat!.width).toBeGreaterThan(300);
      expect(box!.x + box!.width).toBeLessThanOrEqual(panel!.x + 1);
      if (width < 1000) {
        // Who wants the sidebar gets it back, and the panel goes.
        await page.getByRole('button', { name: 'Show the sidebar' }).click();
        await page.locator('.desk-panel').waitFor({ state: 'detached' });
      }
      expect(await page.locator('.desk-side').isVisible()).toBe(true);
      await page.close();
    }
  }, 40_000);

  test(`${name}: beside Web DevTools, too, however wide the panel was made`, async () => {
    const { page } = await open(1512, 800);
    await openChat(page, 'Asks');
    await openPanel(page, 'Notes');
    const grip = page.getByRole('separator', { name: 'Width of the panel' });
    for (let i = 0; i < 30; i++) await grip.press('ArrowLeft');
    // As they make room for themselves (devtools/page/shell.ts).
    const dock = (style: string) => page.evaluate((to) => void (document.documentElement.style.cssText = to), `box-sizing: border-box; ${style}`);
    const widthOf = async (what: string) => (await page.locator(what).boundingBox())!.width;
    for (const [side, taken] of [['right', 400], ['left', 400], ['right', 700]] as const) {
      await dock(`padding-${side}: ${taken}px`);
      await until('the window to follow', async () => Math.abs((await widthOf('.desk')) - (1512 - taken)) < 1 && (await widthOf('.desk-chat')) >= 319);
      expect(await widthOf('.desk-panel')).toBeGreaterThanOrEqual(299);
    }
    // The settings are in the middle of the window, and not of the browser.
    await dock('padding-right: 400px');
    await openSettings(page, 'Features');
    const [all, box] = [(await page.locator('.desk').boundingBox())!, (await page.getByRole('dialog', { name: 'Settings' }).boundingBox())!];
    expect(Math.abs(box.x + box.width / 2 - all.width / 2)).toBeLessThan(2);
    await page.close();
  }, 30_000);

  test(`${name}: the end of a chat stays in sight, whatever comes below it later`, async () => {
    const id = await chatIn('Long');
    for (let i = 0; i < 3; i++) await running.say(`many lines\n${'and more\n'.repeat(20)}`, id);
    const { page, field } = await open(1280, 600);
    await openChat(page, 'Long');
    const log = page.getByRole('log');
    const left = () => log.evaluate((e) => e.scrollHeight - e.clientHeight - e.scrollTop);
    await until('the end', async () => (await left()) < 2);
    await field.fill('write new.txt some words');
    await field.press('Enter');
    await log.locator('.chg').waitFor();
    await page.waitForTimeout(200);
    expect(await left()).toBeLessThan(2);
    // As wide as the messages, however wide the window is.
    await page.setViewportSize({ width: 1800, height: 600 });
    const [card, message] = [(await log.locator('.chg').boundingBox())!, (await log.locator('article').last().boundingBox())!];
    expect([card.x, card.width]).toEqual([message.x, message.width]);
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.reload();
    await log.locator('.chg').waitFor();
    await page.waitForTimeout(200);
    expect(await left()).toBeLessThan(2);
    // What somebody opens at the end stays under their pointer, whatever goes on.
    await field.fill(`permit edit ${path.join(project(), 'b.ts')}`);
    await field.press('Enter');
    await page.locator('.dt-perm-card').getByRole('button', { name: 'Allow' }).click();
    await page.getByText('You said yes').last().waitFor();
    await until('the end again', async () => (await left()) < 2);
    await log.locator('.chg header > button').last().click();
    const steps = log.locator('.dt-activity-summary').last();
    await steps.click();
    const tool = log.locator('.dt-tool-summary').last();
    await tool.click();
    const y = (await tool.boundingBox())!.y;
    await running.say('and more', id);
    await page.waitForTimeout(300);
    expect(Math.abs((await tool.boundingBox())!.y - y)).toBeLessThan(3);
    // Whoever reads further up stays there.
    await log.hover();
    await page.mouse.wheel(0, -400);
    await until('some way up', async () => (await left()) > 200);
    const at = await left();
    await running.say('more', id);
    expect(await left()).toBeGreaterThan(at - 2);
    // And the button that leads back is below every menu.
    const down = page.getByRole('button', { name: 'Scroll to bottom' });
    await down.waitFor();
    await page.locator('.vn-hm-trigger').click();
    const menu = page.getByRole('menu', { name: 'Model' });
    await menu.waitFor();
    const over = await page.evaluate(() => {
      const button = document.querySelector('.vn-scroll-bottom-btn')!;
      const list = document.querySelector<HTMLElement>('.vn-model-menu')!;
      const box = button.getBoundingClientRect();
      // The two meet only in a narrow panel, so it is brought there.
      list.style.position = 'fixed';
      Object.assign(list.style, { left: `${box.left - 20}px`, top: `${box.top - 20}px`, bottom: 'auto', right: 'auto', height: '200px' });
      return document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('.vn-model-menu') !== null;
    });
    expect(over).toBe(true);
    await page.close();
  }, 60_000);

  test(`${name}: the list of commands stays below the bar of the window`, async () => {
    for (const height of [800, 560]) {
      const { page, field, shot } = await open(1280, height);
      await page.keyboard.press('ControlOrMeta+n');
      await field.click();
      await page.keyboard.type('/');
      const list = page.getByRole('listbox', { name: 'Commands' });
      await list.getByRole('option', { name: 'more-20' }).waitFor();
      await shot(`commands-${height}`);
      const [box, bar] = [(await list.boundingBox())!, (await page.locator('.desk-top').boundingBox())!];
      expect(box.y).toBeGreaterThanOrEqual(bar.y + bar.height);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      expect(box.height).toBeGreaterThan(100);
      await page.keyboard.press('Escape');
      await field.fill('');
      await page.close();
    }
  }, 30_000);

  test(`${name}: a page of the settings begins at its beginning`, async () => {
    const { page } = await open(1000, 420);
    await openSettings(page, 'Features');
    const at = () => page.locator('.desk-page').evaluate((e) => e.scrollTop);
    await until('it is scrolled', async () => {
      await page.locator('.desk-page').evaluate((e) => (e.scrollTop = 300));
      return (await at()) > 200;
    });
    const pages = page.getByRole('navigation', { name: 'Settings' }).getByRole('button');
    for (const button of await pages.all())
      if ((await button.innerText()).trim() !== 'Features') {
        await button.click();
        expect(await at()).toBe(0);
      }
    await page.close();
  }, 30_000);

  test(`${name}: a long line of a change can be read to its end`, async () => {
    const id = await chatIn('Wide');
    await running.say(`write wide.txt ${'a '.repeat(300)}END`, id);
    const { page } = await open(700, 700);
    await openChat(page, 'Wide');
    const card = page.locator('.chg').first();
    await card.locator('header > button').first().click();
    await card.getByTitle('wide.txt').click();
    const line = card.locator('[data-kind=add]');
    await line.waitFor();
    const { inner, outer } = await card.locator('.chg-diff').evaluate((e) => ({ inner: e.scrollWidth, outer: e.clientWidth }));
    expect(inner).toBeLessThanOrEqual(outer);
    expect(await line.innerText()).toContain('END');
    await page.close();
  }, 30_000);
}
