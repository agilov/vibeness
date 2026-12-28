/** Pages that do what we had not thought of: each of these has once left the panel dead, gone or outside of the window. */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, webkit, type Browser } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { copySite, startSite, withPanel } from './devtools.ts';
import { drop, temp, until } from './help.ts';

const SHOTS = process.env.SHOTS;
const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const PAGES: Record<string, string> = {
  modal: `<style>dialog { transform: translateX(-20px); overflow: hidden; width: 300px }</style><button id="open" onclick="d.showModal()">Open</button><button id="behind" onclick="this.textContent = 'Used'">Behind</button>
    <dialog id="d" onclick="event.target === this && this.close()"><h2>Really?</h2><button id="sure">Sure</button><button id="more" onclick="e.showModal()">More</button></dialog><dialog id="e"><p>Second</p></dialog>`,
  zoom: '<style>html { zoom: 1.5 }</style><button id="b">Press</button>',
  odd: `<button id="off" disabled>Disabled</button><my-el></my-el><iframe id="fr" srcdoc="<button>In a frame</button>" width="200" height="60"></iframe>
    <script>customElements.define('my-el', class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: 'open' }).innerHTML = '<p><button id="in" onclick="this.textContent = \\'Pressed\\'">In a shadow</button></p>'; } })</script>`,
  vue: `<main id="app"><h2 id="t">A card</h2></main><script>
    const shop = { type: { __name: 'Shop', __file: '%PROJECT%/src/Shop.vue' }, parent: null };
    t.__vueParentComponent = { type: { __name: 'Card', __file: '%PROJECT%/src/Card.vue' }, parent: shop };</script><p id="s">Svelte</p><script>
    s.__svelte_meta = { loc: { file: 'src/Row.svelte', line: 4, column: 2 }, parent: { type: 'component', file: 'src/App.svelte', line: 9, componentTag: 'Row', parent: null } };</script>`,
  outside: `<div id="menu">A menu</div><script>for (const name of ['pointerdown', 'mousedown', 'click', 'focusin']) document.addEventListener(name, (e) => menu.contains(e.target) || menu.remove());</script>`,
  replace: `<button id="html" onclick="document.documentElement.innerHTML = '<head></head><body><h1>New html</h1>'">html</button>
    <button id="root" onclick="const n = document.createElement('html'); n.innerHTML = '<body><h1>New root</h1>'; document.documentElement.replaceWith(n)">root</button>
    <button id="write" onclick="document.open(); document.write('<h1>Written</h1>'); document.close()">write</button>`,
};
const SWALLOW = `<script>window.addEventListener('keydown', (e) => { e.preventDefault(); e.stopImmediatePropagation(); (window.said ??= []).push(e.key) }, true)</script>`;
const OURS = '<script src="/__vibeness/assets/inject.js" data-panel="/__vibeness/panel"></script>';
const HEADS: Record<string, string> = {
  swallow: SWALLOW,
  early: `${OURS}${SWALLOW}`,
  forbids: `<meta http-equiv="content-security-policy" content="frame-src 'none'">`,
};

let folder: string;
let project: string;
let site: Awaited<ReturnType<typeof startSite>>;
beforeAll(async () => {
  folder = temp();
  project = copySite();
  for (const [name, body] of Object.entries(PAGES)) writeFileSync(path.join(project, `${name}.html`), `<!doctype html><html lang="en"><head><title>${name}</title></head><body><h1>${name}</h1>${body.replaceAll('%PROJECT%', project)}</body></html>`);
  for (const [name, head] of Object.entries(HEADS)) writeFileSync(path.join(project, `${name}.html`), `<!doctype html><html lang="en"><head>${head}<title>${name}</title></head><body><h1>${name}</h1></body></html>`);
  writeFileSync(path.join(project, 'whole.html'), '<!DOCTYPE html><html lang="en"><head><title>whole</title></head><body><h1>Rendered</h1><script type="module" src="/whole.jsx"></script></body></html>');
  writeFileSync(path.join(project, 'whole.jsx'), `import { hydrateRoot } from 'react-dom/client';
    const Page = () => <html lang="en"><head><title>whole</title></head><body><h1 onClick={(e) => (e.target.title = 'alive')}>Rendered</h1><script type="module" src="/whole.jsx"></script></body></html>;
    window.wrong = [];
    hydrateRoot(document, <Page />, { onRecoverableError: (e) => window.wrong.push(e.message) });`);
  site = await startSite(await buildRelease(path.join(folder, 'r'), '1'), path.join(folder, 'home'), project);
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
}, 30_000);
afterAll(() => {
  site.stop();
  drop(folder);
  drop(project);
});

for (const kind of [chromium, webkit].filter((k) => existsSync(k.executablePath()))) {
  const name = kind.name();
  let browser: Browser;
  beforeAll(async () => void (browser = await kind.launch()));
  afterAll(() => browser.close());

  const open = async (at: string, { size = { width: 1200, height: 760 }, isFirst = false } = {}) => {
    const context = await browser.newContext({ viewport: size });
    const page = await context.newPage();
    page.setDefaultTimeout(5_000);
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    if (!isFirst) await withPanel(page);
    await page.goto(`${site.url}/${at}.html`);
    const panel = page.frameLocator('iframe[title=Vibeness]');
    const shell = page.locator('.shell');
    return {
      page, panel, shell, problems,
      field: panel.getByRole('textbox', { name: 'Message' }),
      crystal: page.getByRole('button', { name: 'Open Vibeness' }),
      box: async () => {
        const { x, y, width, height } = (await shell.boundingBox())!;
        return [x, y, width, height].map(Math.round) as [number, number, number, number];
      },
      say: (message: object) => page.evaluate((message) => {
        const frame = document.querySelector('vibeness-devtools')!.shadowRoot!.querySelector<HTMLIFrameElement>('iframe[title=Vibeness]')!;
        (frame.contentWindow as any).eval(`parent.postMessage({ vibeness: ${JSON.stringify(message)} }, location.origin)`);
      }, message),
      shot: (what: string) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, `odd-${name}-${what}.png`) }) : null),
      close: () => context.close(),
    };
  };

  test(`${name}: at the first visit there is the crystal and a word about it, once`, async () => {
    const { page, box, crystal, field, shot, close } = await open('index', { isFirst: true });
    await crystal.waitFor();
    expect(await box()).toEqual([1148, 708, 32, 32]);
    expect(await page.locator('.note').innerText()).toMatch(/^Vibeness is here: click, or press (⌘|Ctrl\+)\.$/);
    await shot('first');
    await crystal.click();
    await field.waitFor();
    expect(await page.locator('.note').isVisible()).toBe(false);
    await page.keyboard.press(`${MOD}+.`);
    await crystal.waitFor();
    await page.reload();
    await crystal.waitFor();
    expect(await page.locator('.note').isVisible()).toBe(false);
    await close();
  }, 30_000);

  test(`${name}: nothing is written into the elements of the page`, async () => {
    const { page, say, field, close } = await open('index');
    await field.waitFor();
    // React compares the whole document with what the server has sent.
    const attributes = () => page.evaluate(() => [document.documentElement, document.head, document.body].map((e) => e.getAttributeNames().filter((n) => n !== 'lang' && n !== 'style').concat(e === document.body ? [] : (e.getAttribute('style') ?? []))));
    const nothing = [[], [], []];
    expect(await attributes()).toEqual(nothing);
    expect(await page.evaluate(() => document.adoptedStyleSheets.length)).toBe(0);
    const whole = await open('whole');
    const errors: string[] = [];
    whole.page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    await whole.say({ shell: { dock: 'right' } });
    await whole.page.reload();
    await whole.field.waitFor();
    await until('React', async () => {
      await whole.page.locator('h1').click();
      return (await whole.page.locator('h1').getAttribute('title')) === 'alive';
    });
    expect(await whole.page.evaluate(() => (window as any).wrong)).toEqual([]);
    expect(errors).toEqual([]);
    await whole.close();
    await say({ shell: { dock: 'right' } });
    await until('room', () => page.evaluate(() => getComputedStyle(document.documentElement).paddingRight === '400px'));
    await say({ pick: true });
    await page.locator('.hint').waitFor();
    expect(await attributes()).toEqual(nothing);
    await page.keyboard.press('Escape');
    await say({ shell: 'fold' });
    await until('nothing to be left', () => page.evaluate(() => document.adoptedStyleSheets.length === 0));
    await close();
  }, 30_000);

  test(`${name}: whoever opens the panel can write at once`, async () => {
    const { page, crystal, field, say, close } = await open('index');
    await field.waitFor();
    await page.locator('h1').click();
    await page.keyboard.press(`${MOD}+.`);
    await crystal.waitFor();
    await page.keyboard.press(`${MOD}+.`);
    await until('the keyboard', () => field.evaluate((e) => document.activeElement === e && document.hasFocus()));
    await page.keyboard.type('one ');
    await say({ shell: 'fold' });
    await crystal.click();
    await until('the keyboard', () => field.evaluate((e) => document.activeElement === e && document.hasFocus()));
    await page.keyboard.type('two');
    expect((await field.innerText()).trim()).toBe('one two');
    await close();
  }, 30_000);

  test(`${name}: with a modal dialog of the page`, async () => {
    const { page, panel, crystal, field, box, say, shot, problems, close } = await open('modal');
    await field.fill('kept');
    await panel.locator('body').evaluate(() => void ((window as any).same = true));
    const isSame = () => panel.locator('body').evaluate(() => (window as any).same === true);
    const before = await box();
    await page.locator('#open').click();
    if (await page.evaluate(() => 'moveBefore' in Element.prototype)) {
      await page.waitForTimeout(100);
      expect(await box()).toEqual(before);
      await field.click();
      await page.keyboard.type(' and more');
      await shot('modal');
      await page.locator('#more').click();
      await field.click();
      await page.keyboard.press('End');
      await page.keyboard.type('!');
      expect((await field.innerText()).trim()).toBe('kept and more!');
      await page.evaluate(() => document.querySelector<HTMLDialogElement>('#e')!.close());
      await panel.getByRole('button', { name: 'Pick an element' }).click();
      await page.locator('#sure').click();
      await panel.getByRole('button', { name: 'Remove #sure' }).waitFor();
      expect(await page.evaluate(() => document.querySelector<HTMLDialogElement>('#d')!.open)).toBe(true);
      expect(await isSame()).toBe(true);
      // The framework takes the whole dialog away. What was typed is still there.
      await page.evaluate(() => document.querySelector('#d')!.remove());
      await field.getByText('kept and more!').waitFor();
      expect(await box()).toEqual(before);
    } else {
      await crystal.waitFor();
      expect(await page.locator('.note').innerText()).toStartWith('A dialog of the page is open.');
      await shot('modal');
      await page.keyboard.press(`${MOD}+.`);
      expect((await box())[2]).toBe(32);
      await page.evaluate(() => document.querySelector<HTMLDialogElement>('#d')!.close());
      await field.getByText('kept').waitFor();
      expect(await isSame()).toBe(true);
      expect(await page.locator('.note').isVisible()).toBe(false);
    }
    await page.locator('#behind').click();
    await page.getByText('Used').waitFor();
    await say({ shell: 'fold' });
    expect(problems).toEqual([]);
    await close();
  }, 30_000);

  test(`${name}: a page with zoom`, async () => {
    const { page, box, field, say, panel, shot, close } = await open('zoom');
    await field.waitFor();
    expect(await box()).toEqual([750, 112, 430, 580]);
    await shot('zoom');
    await say({ shell: { dock: 'right' } });
    await until('the edge', async () => (await box())[0] === 800);
    // Its own pixels are larger.
    await until('room', () => page.evaluate(() => Math.round(document.body.getBoundingClientRect().right) <= 800));
    await panel.getByRole('button', { name: 'Pick an element' }).click();
    await page.locator('#b').hover();
    await page.waitForTimeout(100);
    const [target, button] = [(await page.locator('.target').boundingBox())!, (await page.locator('#b').boundingBox())!];
    expect(Math.abs(target.x - button.x) + Math.abs(target.width - button.width)).toBeLessThan(2);
    await close();
  }, 30_000);

  test(`${name}: small windows show all of it`, async () => {
    for (const size of [{ width: 1200, height: 300 }, { width: 320, height: 568 }]) {
      const { box, field, say, shot, close } = await open('index', { size });
      await field.waitFor();
      const isInside = async () => {
        const [x, y, width, height] = await box();
        const at = (await field.boundingBox())!;
        expect([x >= 0, y >= 0, x + width <= size.width, y + height <= size.height, at.y + at.height <= size.height, at.x + at.width <= size.width]).toEqual(Array(6).fill(true));
      };
      await isInside();
      await shot(`small-${size.width}`);
      await say({ shell: { dock: 'right' } });
      await until('the edge', async () => (await box())[1] === 0);
      await isInside();
      await close();
    }
  }, 30_000);

  test(`${name}: picks what is disabled, a frame, and what is in a shadow root`, async () => {
    const { page, panel, field, shot, problems, close } = await open('odd');
    await field.waitFor();
    const pick = async (at: { x: number; y: number }) => {
      await panel.getByRole('button', { name: 'Pick an element' }).click();
      await page.locator('.hint').waitFor();
      await page.mouse.move(at.x, at.y);
      await page.waitForTimeout(80);
      const said = await page.locator('.name').innerText();
      await page.mouse.click(at.x, at.y);
      await page.locator('.hint').waitFor({ state: 'detached' });
      return said;
    };
    const middle = async (selector: string) => {
      const { x, y, width, height } = (await page.locator(selector).boundingBox())!;
      return { x: x + width / 2, y: y + height / 2 };
    };
    expect(await pick(await middle('#off'))).toStartWith('button#off');
    expect(await pick(await middle('#in'))).toStartWith('button#in');
    expect(await pick(await middle('#fr'))).toStartWith('iframe#fr');
    const chips = panel.getByRole('button', { name: /^Remove / });
    await until('three chips', async () => (await chips.count()) === 3);
    expect(await page.locator('#in').innerText()).toBe('In a shadow');
    // Escape also when the pointer is over a frame.
    await panel.getByRole('button', { name: 'Pick an element' }).click();
    await page.locator('.hint').waitFor();
    const at = await middle('#fr');
    await page.keyboard.down(MOD);
    await page.mouse.click(at.x, at.y);
    await page.keyboard.up(MOD);
    await shot('frame');
    await page.keyboard.press('Escape');
    await page.locator('.hint').waitFor({ state: 'detached' });
    // A tool finds it again by what the chip says.
    await field.fill('tool page_click {"selector":"body > my-el >>> #in"}');
    await field.press('Enter');
    await page.getByText('Pressed').waitFor();
    expect(problems).toEqual([]);
    await close();
  }, 30_000);

  test(`${name}: says which file of Vue and Svelte it is`, async () => {
    const { page, panel, field, close } = await open('vue');
    await field.waitFor();
    for (const [at, chip] of [['#t', 'Card'], ['#s', 'Row :4']] as const) {
      await panel.getByRole('button', { name: 'Pick an element' }).click();
      await page.locator('.hint').waitFor();
      await page.locator(at).click();
      await panel.getByRole('button', { name: `Remove ${chip}`, exact: true }).waitFor();
    }
    await field.fill('tool page_get_dom {"selector":"#t"}');
    await field.press('Enter');
    await panel.getByText('src/Shop.vue').first().waitFor();
    const said = await panel.getByRole('log').innerText();
    expect(said).toContain('"file": "src/Card.vue"');
    expect(said).not.toContain(project);
    await close();
  }, 30_000);

  test(`${name}: a policy without frames is told in the box`, async () => {
    const { page, shell, crystal, problems, shot, close } = await open('forbids');
    await page.getByText("frame-src 'self'").waitFor();
    expect(await shell.innerText()).toContain('Vibeness could not open its panel');
    await shot('forbids');
    await page.getByRole('button', { name: 'Fold' }).click();
    await crystal.click();
    await page.getByText("frame-src 'self'").waitFor();
    expect(problems).toEqual([]);
    await close();
  }, 30_000);

  test(`${name}: comes back when the page is written anew`, async () => {
    for (const [how, words] of [['html', 'New html'], ['root', 'New root'], ['write', 'Written']] as const) {
      const { page, field, crystal, close } = await open('replace');
      await field.waitFor();
      await page.locator(`#${how}`).click();
      await page.getByText(words).waitFor();
      await field.waitFor();
      // It still hears the page and the panel.
      await page.locator('h1').click();
      await page.keyboard.press(`${MOD}+.`);
      await crystal.click();
      await field.fill('tool page_get_state {}');
      await field.press('Enter');
      await page.frameLocator('iframe[title=Vibeness]').getByRole('log').getByText(words).waitFor();
      await close();
    }
  }, 40_000);

  test(`${name}: the page does not notice what is done with us, and cannot keep the keys`, async () => {
    const one = await open('outside');
    await one.field.waitFor();
    await one.say({ shell: 'fold' });
    await one.crystal.click();
    await one.field.click();
    expect(await one.page.locator('#menu').count()).toBe(1);
    await one.close();
    const two = await open('swallow');
    await two.panel.getByRole('button', { name: 'Pick an element' }).click();
    await two.page.locator('.hint').waitFor();
    await two.page.keyboard.press('Escape');
    await two.page.locator('.hint').waitFor({ state: 'detached' });
    await two.close();
    // Heard first by whoever is first in the page.
    const three = await open('early');
    await three.field.waitFor();
    await three.page.locator('h1').click();
    await three.page.keyboard.press(`${MOD}+.`);
    await three.crystal.waitFor();
    await three.close();
  }, 30_000);
}
