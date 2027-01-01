/** Two chats side by side, and one in a window of its own. */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import path from 'node:path';
import { chromium, webkit, type Browser, type Page } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { panes, readPlaces } from '../src/window/panes.ts';
import { AGENT, chatOf, drop, repository, startCore, statusIn, temp, until } from './help.ts';

const SHOTS = process.env.SHOTS;
let folder: string;
let release: string;
beforeAll(async () => {
  folder = temp();
  release = await buildRelease(path.join(folder, 'r'), '1');
}, 30_000);
afterAll(() => drop(folder));

test('places: no chat is there twice, and nobody sees half of a change', () => {
  const { chat, places, openBeside, close, leave, begun, only } = panes({ all: [{ id: 'a', chat: 'one' }], at: 'a' });
  const now = () => places.get().all.map((p) => (p.id === places.get().at ? `[${p.chat}]` : String(p.chat))).join(' ');
  const seen: string[] = [];
  places.subscribe(() => seen.push(now()));
  const heard: Array<string | null> = [];
  chat.subscribe(() => heard.push(chat.get()));
  openBeside('two');
  chat.set('one');
  chat.set('two');
  chat.set('three');
  openBeside('four');
  openBeside('three');
  expect(seen).toEqual(['one [two]', '[one] two', 'one [two]', 'one [three]', '[four] three', 'four [three]']);
  expect(heard).toEqual(['two', 'one', 'two', 'three', 'four', 'three']);
  // The one that stays keeps its place, and what is opened next is at the right again.
  leave('four');
  openBeside(null);
  expect(now()).toBe('three [null]');
  chat.set('three');
  begun('five');
  expect(now()).toBe('[three] five');
  close('a');
  expect(now()).toBe('[three]');
  only(null);
  expect(now()).toBe('[null]');
  leave('nobody');
  chat.set('six');
  leave('six');
  expect(now()).toBe('[null]');
  for (const bad of [null, '', '{}', '{"all":[],"at":"a"}', '{"all":[{"id":"a","chat":"x"},{"id":"b","chat":"x"}],"at":"a"}', '{"all":[{"id":"a","chat":1}],"at":"a"}']) expect(readPlaces(bad)).toBeNull();
  expect(readPlaces(JSON.stringify(places.get()))).toEqual(places.get());
});

for (const [name, kind] of [['webkit', webkit], ['chromium', chromium]] as const) {
  let browser: Browser;
  let running: Awaited<ReturnType<typeof startCore>>;
  let project: string;
  const home = () => path.join(folder, name);
  beforeAll(async () => {
    browser = await kind.launch();
    running = await startCore({ release, home: home(), agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'] } });
    project = repository(path.join(home(), 'shop'), { 'a.ts': 'one\n' });
  }, 30_000);
  afterAll(async () => {
    await browser.close();
    await running.stop();
  });
  const problems: string[] = [];
  const watch = (page: Page) => {
    page.setDefaultTimeout(5_000);
    page.on('pageerror', (e) => problems.push(e.message));
    return page;
  };
  const open = async (width = 1280, height = 760) => {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = watch(await context.newPage());
    await page.goto(`${running.url}/#owner`);
    await page.getByRole('textbox', { name: 'Message' }).waitFor();
    const pane = (title: string) => page.getByRole('group', { name: title, exact: true });
    return {
      page, context, pane, field: (title: string) => pane(title).getByRole('textbox', { name: 'Message' }), shot: (what: string) => SHOTS && page.screenshot({ path: path.join(SHOTS, `split-${name}-${what}.png`) }),
      row: (title: string) => page.getByRole('button', { name: `idle ${title}`, exact: true }),
      beside: async (title: string) => {
        await page.locator('[data-row]').filter({ hasText: title }).first().click({ button: 'right' });
        await page.getByRole('menuitem', { name: 'Open beside' }).click();
      },
    };
  };
  const chat = async (title: string, ...messages: string[]) => {
    const id = await running.owner.call<string>('chats.create', { folder: project, title });
    for (const text of messages) await running.say(text, id);
    return id;
  };

  test(`${name}: each has a message of its own, keys go to the one with the focus, and a reload keeps both`, async () => {
    const [one, two] = [await chat('One', 'first', 'many lines\n' + 'and more\n'.repeat(60)), await chat('Two', 'second')];
    const { page, context, pane, field, shot, row, beside } = await open();
    await row('One').click();
    await page.getByRole('textbox', { name: 'Message' }).pressSequentially('for one');
    await beside('Two');
    await pane('Two').getByText('second', { exact: true }).first().waitFor();
    // Whoever opens a chat wants to write in it, and the other one keeps what it has.
    await page.keyboard.type('for two');
    await shot('two');
    // Each title stands above its chat, whether the sidebar is there or not.
    const isAbove = async () => {
      const [title, below] = [(await page.getByRole('button', { name: 'Close One' }).locator('..').boundingBox())!, (await pane('Two').boundingBox())!];
      return Math.abs(title.x + title.width - below.x) < 2;
    };
    await until('the title', isAbove);
    // As the shell says it where its buttons are over the page, which makes the sidebar wider.
    const controls = (left: string | null) => page.evaluate((px) => {
      const root = document.documentElement;
      if (px) root.style.setProperty('--window-controls-inset-left', px), (root.dataset.windowControls = 'left');
      else delete root.dataset.windowControls;
    }, left);
    await controls('120px');
    await until('the title', isAbove);
    await controls(null);
    await page.keyboard.press('ControlOrMeta+b');
    await until('the title', isAbove);
    await shot('folded');
    await page.keyboard.press('ControlOrMeta+b');
    expect([await field('One').innerText(), await field('Two').innerText()]).toEqual(['for one', 'for two']);
    await pane('One').getByRole('log').evaluate((e) => e.scrollTo(0, 0));
    await field('One').click();
    await field('One').press('End');
    await page.keyboard.type('!');
    expect([await field('One').innerText(), await field('Two').innerText()]).toEqual(['for one!', 'for two']);
    expect(await pane('One').getByRole('log').evaluate((e) => e.scrollTop)).toBe(0);

    await page.keyboard.press('Enter');
    await until('the answer', () => chatOf(home(), one).messages.length === 6 && statusIn(home(), one) === 'idle');
    expect(chatOf(home(), two).messages).toHaveLength(2);
    expect(await field('Two').innerText()).toBe('for two');

    // Both work; Esc stops the one in which the user is.
    await field('One').fill('count 3000 10');
    await field('One').press('Enter');
    await field('Two').fill('count 3000 10');
    await field('Two').press('Enter');
    await until('both to work', () => statusIn(home(), one) === 'working' && statusIn(home(), two) === 'working');
    await pane('One').getByText(/^1 2 3 /).waitFor();
    await pane('Two').getByRole('button', { name: 'Stop' }).waitFor();
    await shot('work');
    await page.keyboard.press('Escape');
    await until('the second to stop', () => statusIn(home(), two) === 'idle');
    expect(statusIn(home(), one)).toBe('working');
    await field('One').click();
    await page.keyboard.press('Escape');
    await until('the first to stop', () => statusIn(home(), one) === 'idle');

    await page.keyboard.press('ControlOrMeta+f');
    await pane('One').locator('.feed-find').waitFor();
    expect(await page.locator('.feed-find').count()).toBe(1);
    await page.keyboard.press('Escape');

    // The one in the sidebar that is there already gets the focus and is not shown twice.
    await field('Two').fill('kept');
    await row('One').click();
    expect(await page.locator('.desk-pane').count()).toBe(2);
    await until('the focus', () => field('One').evaluate((e) => e === document.activeElement));
    await page.reload();
    await field('Two').getByText('kept').waitFor();
    expect(await pane('One').getAttribute('data-focused')).toBe('true');

    await page.getByRole('separator', { name: 'Width of the left chat' }).focus();
    const before = (await pane('One').boundingBox())!.width;
    await page.keyboard.press('ArrowRight');
    await until('it to be wider', async () => (await pane('One').boundingBox())!.width > before);

    await page.getByRole('button', { name: 'Close One' }).click();
    await until('one', async () => (await page.locator('.desk-pane').count()) === 1);
    expect(await page.getByRole('textbox', { name: 'Message' }).innerText()).toBe('kept');
    await context.close();
    expect(problems).toEqual([]);
  }, 60_000);

  test(`${name}: a new chat beside another one, little room, and what is removed`, async () => {
    await chat('Left', 'here');
    const { page, context, pane, row, shot } = await open(1000);
    await row('Left').click();
    await page.keyboard.press('ControlOrMeta+\\');
    await page.getByRole('group', { name: 'New chat', exact: true }).waitFor();
    await shot('new');
    await page.keyboard.type('hello there');
    await page.keyboard.press('Enter');
    // While it begins, the user goes back to the other one.
    await pane('Left').getByRole('log').click();
    await pane('hello there').getByText(/^hello there/).first().waitFor();
    expect(await pane('Left').getAttribute('data-focused')).toBe('true');
    await until('the answer', async () => (await row('hello there').count()) === 1);

    // Without room for two, there is the one with the focus, and the other one comes back.
    await page.setViewportSize({ width: 700, height: 760 });
    await until('one', async () => (await page.locator('.desk-pane').count()) === 1);
    expect(await page.locator('.desk-title').innerText()).toBe('Left');
    await shot('narrow');
    await page.setViewportSize({ width: 1280, height: 760 });
    await pane('hello there').waitFor();
    await page.getByRole('button', { name: 'Show the panels' }).click();
    await page.waitForTimeout(200);
    await shot('panel');
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);

    const gone = (await running.owner.states())['base.chats'].find((c: { title: string }) => c.title === 'hello there').id;
    await running.owner.call('chats.remove', { chat: gone, sure: true });
    await until('one', async () => (await page.locator('.desk-pane').count()) === 1);
    expect(await page.locator('.desk-title').innerText()).toBe('Left');
    await context.close();
    expect(problems).toEqual([]);
  }, 60_000);

  test(`${name}: who goes on writing while the chat is made keeps the cursor`, async () => {
    const { page, context } = await open();
    const field = page.getByRole('textbox', { name: 'Message' });
    // At which letter the chat arrives is chance.
    for (let i = 0; i < 6; i++) {
      await page.keyboard.press('ControlOrMeta+n');
      await field.click();
      await page.keyboard.type(`quick ${i}`);
      await page.keyboard.press('Enter');
      await page.keyboard.type('what comes after it', { delay: 4 + i });
      await page.locator('.desk-title').getByText(`quick ${i}`).waitFor();
      expect(await field.innerText()).toBe('what comes after it');
    }
    await context.close();
    expect(problems).toEqual([]);
  }, 60_000);

  test(`${name}: a window of its own`, async () => {
    const id = await chat('Apart', 'alone');
    await chat('Main', 'main');
    const { page, context, row } = await open();
    await row('Main').click();
    await page.locator('[data-row]').filter({ hasText: 'Apart' }).first().click({ button: 'right' });
    const [own] = await Promise.all([page.waitForEvent('popup'), page.getByRole('menuitem', { name: 'Open in its own window' }).click()]);
    watch(own);
    await own.getByRole('log').getByText('alone', { exact: true }).first().waitFor();
    await until('its title', async () => (await own.title()) === 'Apart');
    expect([await own.locator('.desk-side').isVisible(), new URL(own.url()).search, await page.locator('.desk-title').innerText()]).toEqual([false, '', 'Main']);
    if (SHOTS) await own.screenshot({ path: path.join(SHOTS, `split-${name}-own.png`) });
    await own.reload();
    const field = own.getByRole('textbox', { name: 'Message' });
    await field.fill('from there');
    await field.press('Enter');
    await until('the answer', () => chatOf(home(), id).messages.length === 4);
    // The next window begins as the last usual one.
    const next = watch(await context.newPage());
    await next.goto(`${running.url}/#owner`);
    await next.locator('.desk-title').getByText('Main').waitFor();
    expect(await next.locator('.desk-side').isVisible()).toBe(true);
    await context.close();
    expect(problems).toEqual([]);
  }, 60_000);
}
