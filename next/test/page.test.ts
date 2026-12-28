/** What Web DevTools have in the page itself: the frame, picking, pictures, and the hands of the agent. */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, webkit, type Browser, type BrowserContext, type Page } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import type { Chat } from '../src/base/chat.ts';
import { statusOf } from '../src/base/chat.ts';
import { copySite, startSite, withPanel } from './devtools.ts';
import { chatOf, drop, Remote, temp, until } from './help.ts';

const SHOTS = process.env.SHOTS;
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
let folder: string;
let home: string;
let project: string;
let site: Awaited<ReturnType<typeof startSite>>;
beforeAll(async () => {
  folder = temp();
  home = path.join(folder, 'home');
  site = await startSite(await buildRelease(path.join(folder, 'r'), '1'), home, (project = copySite()));
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
}, 30_000);
afterAll(() => {
  site.stop();
  drop(folder);
  drop(project);
});

async function open(context: BrowserContext, at = '/', isFirst = false) {
  const page = await context.newPage();
  page.setDefaultTimeout(5_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  if (!isFirst) await withPanel(page);
  await page.goto(`${site.url}${at}`);
  return { page, problems, ...(await partsOf(page)) };
}
async function partsOf(page: Page) {
  const panel = page.frameLocator('iframe[title=Vibeness]');
  const shell = page.locator('.shell');
  const box = async () => (await shell.boundingBox())!;
  return {
    panel,
    shell,
    box,
    field: panel.getByRole('textbox', { name: 'Message' }),
    crystal: page.getByRole('button', { name: 'Open Vibeness' }),
    /** As the panel says it. */
    say: (message: object) => page.evaluate((message) => {
      const frame = document.querySelector('vibeness-devtools')!.shadowRoot!.querySelector('iframe')!;
      (frame.contentWindow as any).eval(`parent.postMessage({ vibeness: ${JSON.stringify(message)} }, location.origin)`);
    }, message),
  };
}
const shot = (page: Page, name: string) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `page-${name}.png`) }) : null);
const about = (box: { x: number; y: number; width: number; height: number }) => [box.x, box.y, box.width, box.height].map(Math.round);

for (const kind of [chromium, webkit].filter((k) => existsSync(k.executablePath()))) {
  const name = kind.name();
  let browser: Browser;
  beforeAll(async () => void (browser = await kind.launch()));
  afterAll(() => browser.close());
  const context = (size = { width: 1200, height: 760 }) => browser.newContext({ viewport: size });

  test(`${name}: folds into the crystal and back, by key, click and Escape, and stays as it was left`, async () => {
    const own = await context();
    const { page, box, crystal, field, problems } = await open(own);
    await field.waitFor();
    expect(about(await box())).toEqual([750, 112, 430, 580]);
    await shot(page, `${name}-float`);
    await field.click();
    await page.keyboard.press('Escape');
    await crystal.waitFor();
    expect(about(await box())).toEqual([750, 112, 32, 32]);
    await page.waitForTimeout(1_200);
    await shot(page, `${name}-folded`);
    // The keyboard is back at the page.
    await page.keyboard.press(`${MOD}+.`);
    await crystal.waitFor({ state: 'hidden' });
    await field.click();
    await page.keyboard.press(`${MOD}+.`);
    await crystal.click();
    expect(about(await box())).toEqual([750, 112, 430, 580]);
    await page.keyboard.press(`${MOD}+.`);
    await crystal.waitFor();
    await page.reload();
    await crystal.waitFor();
    // A new window, too.
    const next = await open(own);
    await next.crystal.waitFor();
    expect(problems).toEqual([]);
    await own.close();
  }, 30_000);

  test(`${name}: is dragged by the header of the panel and by the crystal, and never leaves the window`, async () => {
    const own = await context();
    const { page, box, crystal, panel, say } = await open(own);
    const header = panel.locator('.pan > header').first();
    // What the header of the panel does.
    await header.evaluate((at) => at.addEventListener('pointerdown', (e) => parent.postMessage({ vibeness: { drag: { x: (e as MouseEvent).screenX, y: (e as MouseEvent).screenY } } }, location.origin)));
    const at = (await header.boundingBox())!;
    const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.waitForTimeout(50);
    await page.mouse.move(x - 100, y + 10, { steps: 5 });
    await page.mouse.move(x - 200, y + 30, { steps: 5 });
    await page.mouse.up();
    expect(about(await box())).toEqual([550, 142, 430, 580]);
    await page.mouse.move(x, y);
    expect(about(await box())).toEqual([550, 142, 430, 580]);
    await say({ shell: 'fold' });
    await crystal.hover();
    await page.mouse.down();
    await page.mouse.move(2_000, 2_000, { steps: 5 });
    await page.mouse.up();
    expect(about(await box())).toEqual([1160, 720, 32, 32]);
    // It was a drag and no click. Now it is one, and there is room for all of it.
    await crystal.click();
    expect(about(await box())).toEqual([762, 172, 430, 580]);
    await own.close();
  }, 30_000);

  test(`${name}: is made larger at its edges; a small window is not remembered`, async () => {
    const own = await context();
    const { page, box, field } = await open(own);
    await field.waitFor();
    const drag = async (side: string, dx: number, dy: number) => {
      const grip = (await page.locator(`.grip[data-side=${side}]`).boundingBox())!;
      const [x, y] = [grip.x + grip.width / 2, grip.y + grip.height / 2];
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + dx, y + dy, { steps: 6 });
      await page.mouse.up();
    };
    await drag('nw', -50, -40);
    expect(about(await box())).toEqual([700, 72, 480, 620]);
    await drag('w', 400, 0);
    expect(about(await box())).toEqual([860, 72, 320, 620]);
    await drag('w', -160, 0);
    await page.setViewportSize({ width: 420, height: 500 });
    await until('the smaller one', async () => (await box()).width === 404);
    expect(about(await box())).toEqual([8, 8, 404, 484]);
    await page.setViewportSize({ width: 1200, height: 760 });
    await until('the one from before', async () => (await box()).width === 480);
    expect(about(await box())).toEqual([700, 72, 480, 620]);
    await own.close();
  }, 30_000);

  test(`${name}: docked, it takes its place from the page, and keeps clear of the buttons of the window`, async () => {
    const own = await context();
    const { page, box, crystal, panel, say, field } = await open(own, '/shop.html');
    await field.waitFor();
    const padding = () => page.evaluate(() => [getComputedStyle(document.documentElement).paddingLeft, getComputedStyle(document.documentElement).paddingRight]);
    const clear = () => panel.locator('html').evaluate((e) => ['left', 'right'].map((s) => e.style.getPropertyValue(`--window-controls-inset-${s}`)));
    await say({ shell: { dock: 'right' } });
    await until('the page to make room', async () => (await padding())[1] === '400px');
    expect(about(await box())).toEqual([800, 0, 400, 760]);
    await shot(page, `${name}-right`);
    await page.evaluate(() => document.documentElement.style.setProperty('--window-controls-inset-left', '70px'));
    await page.waitForTimeout(100);
    expect(await clear()).toEqual(['0px', '0px']);
    await say({ shell: 'fold' });
    await until('the page to have it back', async () => (await padding())[1] === '0px');
    expect(about(await box())).toEqual([1166, 6, 34, 38]);
    await page.waitForTimeout(1_200);
    await shot(page, `${name}-tab`);
    await crystal.click();
    await say({ shell: { dock: 'left' } });
    await until('the page to make room', async () => (await padding()).join() === '400px,0px');
    expect(about(await box())).toEqual([0, 0, 400, 760]);
    await until('the header to know', async () => (await clear())[0] === '70px');
    // Gone, as in full screen.
    await page.evaluate(() => document.documentElement.style.removeProperty('--window-controls-inset-left'));
    await until('the header to know', async () => (await clear())[0] === '0px');
    await say({ shell: { dock: 'float' } });
    await until('the page to have it back', async () => (await padding()).join() === '0px,0px');
    await own.close();
  }, 30_000);

  test(`${name}: picks several elements, with their line in the source`, async () => {
    const own = await context();
    const { page, box, panel, field, crystal, problems } = await open(own, '/shop.html');
    await field.fill('Look at');
    await panel.getByRole('button', { name: 'Pick an element' }).click();
    await crystal.waitFor();
    const hint = page.locator('.hint-text');
    expect(await hint.innerText()).toContain('Pick element: Click to attach');
    await page.keyboard.down(MOD);
    await page.getByRole('heading', { name: 'Large' }).click();
    await page.getByText('$4 a month').click();
    await page.getByRole('heading', { name: 'A shop' }).click();
    await page.getByRole('heading', { name: 'A shop' }).click();
    await page.keyboard.up(MOD);
    expect(await hint.innerText()).toStartWith('2 selected');
    await page.getByRole('button', { name: 'Add to cart' }).hover();
    expect(await page.locator('.name').innerText()).toStartWith('<Shop> button · ');
    await shot(page, `${name}-pick`);
    await page.keyboard.press('Enter');
    await until('the panel to be back', async () => (await box()).width === 430);
    const code = readFileSync(path.join(project, 'shop.jsx'), 'utf8').split('\n');
    const lineOf = (text: string) => code.findIndex((l) => l.includes(text)) + 1;
    await panel.getByRole('button', { name: `Remove Plan shop.jsx:${lineOf('<h3>')}` }).waitFor();
    await shot(page, `${name}-picked`);
    await field.press('Enter');
    const chat = await newest((c) => c.messages.length === 2 && statusOf(c) === 'idle');
    const [first, second] = chat.messages[0]!.chips!.map((c) => (c.kind === 'note' ? c.text : ''));
    expect(first).toContain(`Source: shop.jsx:${lineOf('<h3>')}\n<Plan> is used at: shop.jsx:${lineOf('name="Large"')}\n`);
    expect(first).toContain('Selector: ');
    expect(first).toContain('Text: "Large"');
    expect(first).toContain('font-weight: 700');
    expect(first).toContain('<h3>Large</h3>');
    expect(second).toContain(`<Plan> is used at: shop.jsx:${lineOf('name="Small"')}`);
    // The page has heard nothing of all this, and hears the next click.
    await page.getByRole('button', { name: 'Add to cart' }).click();
    await page.getByText('In the cart: 1').waitFor();
    // Escape changes nothing.
    await panel.getByRole('button', { name: 'Pick an element' }).click();
    await crystal.waitFor();
    await page.keyboard.press('Escape');
    await until('the panel to be back', async () => (await box()).width === 430);
    expect(await panel.getByRole('button', { name: /^Remove/ }).count()).toBe(0);
    expect(problems).toEqual([]);
    await own.close();
  }, 30_000);

  test(`${name}: takes pictures of the page and of an area, without itself`, async () => {
    const own = await context();
    const { page, panel, field, box, crystal, say } = await open(own, '/shop.html');
    await field.waitFor();
    // Where the panel is, everything is red.
    await page.evaluate(() => { document.body.style.background = 'rgb(200, 0, 0)'; scrollTo(0, 40); });
    await panel.getByRole('button', { name: 'Add to the message' }).click();
    await panel.getByRole('menuitem', { name: 'Attach page screenshot' }).click();
    await panel.getByRole('button', { name: 'Remove page-screenshot.jpg' }).waitFor({ timeout: 10_000 });
    await say({ picture: 'area' });
    await crystal.waitFor();
    await page.mouse.move(120, 120);
    await page.mouse.down();
    await page.mouse.move(320, 260, { steps: 4 });
    await shot(page, `${name}-area`);
    await page.mouse.up();
    await panel.getByRole('button', { name: 'Remove area-screenshot.jpg' }).waitFor({ timeout: 10_000 });
    expect((await box()).width).toBe(430);
    await field.press('End');
    await field.press('Enter');
    const chat = await newest((c) => c.messages.length === 2 && statusOf(c) === 'idle');
    const pictures = chat.messages[0]!.chips!.map((c) => readFileSync(path.join(home, 'data/chats/files', chat.id, (c as { id: string }).id)));
    // In the middle of the panel, and in the size it was drawn in.
    const look = (bytes: Buffer, x: number, y: number) => page.evaluate(async ([data, x, y]) => {
      const image = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${data}`)).blob());
      const canvas = new OffscreenCanvas(image.width, image.height);
      const at = canvas.getContext('2d')!;
      at.drawImage(image, 0, 0);
      return { size: [image.width, image.height], pixel: [...at.getImageData(x, y, 1, 1).data].slice(0, 3) };
    }, [bytes.toString('base64'), x, y] as const);
    const whole = await look(pictures[0]!, 960, 400);
    expect(whole.size).toEqual([1200, 760]);
    expect(whole.pixel[0]).toBeGreaterThan(180);
    expect(whole.pixel[1]).toBeLessThan(30);
    expect((await look(pictures[1]!, 5, 5)).size).toEqual([200, 140]);
    if (SHOTS) for (const [i, bytes] of pictures.entries()) await Bun.write(path.join(SHOTS, `page-${name}-taken-${i}.jpg`), bytes);
    await own.close();
  }, 40_000);

  test(`${name}: hides in the dock of Vite DevTools, if there is one`, async () => {
    const own = await context();
    const { page, shell, crystal, say, field } = await open(own);
    await field.waitFor();
    const toggle = () => page.evaluate(async (at) => (await import(at)).default(), `${site.core}/assets/dock.js`);
    await say({ shell: 'hide' });
    // Nobody could bring it back otherwise.
    await crystal.click();
    await page.evaluate(() => {
      const dock = document.createElement('devframes-dock-embedded');
      dock.attachShadow({ mode: 'open' }).innerHTML = '<button style="position: fixed; left: 100px; bottom: 10px; width: 30px; height: 30px">V</button>';
      document.body.append(dock);
    });
    await say({ shell: 'hide' });
    await shell.waitFor({ state: 'hidden' });
    await page.locator('.ghost').waitFor({ state: 'detached' });
    await toggle();
    await field.waitFor();
    await toggle();
    await shell.waitFor({ state: 'hidden' });
    await page.reload();
    await shell.waitFor({ state: 'attached' });
    expect(await shell.isVisible()).toBe(false);
    await page.keyboard.press(`${MOD}+.`);
    await field.waitFor();
    await own.close();
  }, 30_000);
}

/** The chat that was made last, as soon as it is as wanted. */
const seen = new Set<string>();
const newest = async (is: (chat: Chat) => boolean): Promise<Chat> => {
  const chats = await until('a new chat', async () => {
    const all = (await new Remote(site.core, site.token).states())['base.chats'] as Array<{ id: string }>;
    const fresh = all.filter((c) => !seen.has(c.id));
    return fresh.length > 0 && is(chatOf(home, fresh[0]!.id)) ? all : null;
  });
  const fresh = chats.find((c) => !seen.has(c.id))!;
  for (const { id } of chats) seen.add(id);
  return chatOf(home, fresh.id);
};
