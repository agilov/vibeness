import { afterAll, beforeAll, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { chromium, webkit, type Browser, type Page } from 'playwright';
import { withPanel } from './devtools.ts';
import { AGENT, drop, freePort, Remote, temp, until } from './help.ts';

// `bun run dev`: Vibeness with Web DevTools in it, for work on Vibeness itself.
const SHOTS = process.env.SHOTS;
let folder: string;
let url: string;
let child: Bun.Subprocess;
let port: number;
let app: Remote;
beforeAll(async () => {
  folder = temp();
  port = await freePort();
  url = `http://127.0.0.1:${port}`;
  child = Bun.spawn(['bun', path.join(import.meta.dir, '../scripts/dev.ts'), '--port', String(port), '--home', path.join(folder, 'dev'), '--agent', `node ${AGENT.args[0]} --offers config`], { env: { ...process.env, VIBENESS_HOME: path.join(folder, 'usual') }, stdout: 'ignore', stderr: 'inherit' });
  await until('dev', async () => (await fetch(`${url}/__vibeness/panel`)).ok, 30_000);
  app = new Remote(url, 'dev');
}, 40_000);
afterAll(async () => {
  child.kill('SIGTERM');
  await child.exited;
  drop(folder);
});

for (const [name, kind] of [['webkit', webkit], ['chromium', chromium]] as const)
  test(`${name}: Web DevTools are in Vibeness, know its code, and a chat goes there and back`, async () => {
    const browser: Browser = await kind.launch();
    const context = await browser.newContext({ viewport: { width: 1500, height: 860 } });
    const page: Page = await context.newPage();
    page.setDefaultTimeout(20_000);
    const problems: string[] = [];
    page.on('pageerror', (e) => problems.push(e.message));
    await withPanel(page);
    await page.goto(`${url}/#dev`);
    const shot = (what: string) => SHOTS && page.screenshot({ path: path.join(SHOTS, `dev-${name}-${what}.png`) });
    const panel = page.frameLocator('iframe[title=Vibeness]');
    const theirs = panel.getByRole('textbox', { name: 'Message' });
    const ours = page.getByRole('textbox', { name: 'Message' });
    await theirs.waitFor();
    await ours.waitFor();
    // All of the window is there.
    await page.getByRole('button', { name: 'Search' }).waitFor();
    await page.locator('.side').waitFor();
    await shot('both');

    // An element of the window: the agent hears the file and the line.
    await panel.getByRole('button', { name: /^Pick/ }).click();
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await panel.locator('[data-chip]').waitFor();
    await theirs.press('Enter');
    const said = await until('what the agent was told', async () => {
      const all = await panel.locator('body').evaluate(() => sessionStorage.getItem('vibeness:chat'));
      return all;
    });
    expect(said).toBeTruthy();
    const chat = await panel.locator('[data-role=agent]').last().innerText();
    expect(chat).toMatch(/app\/features\/desktop\/ui\.tsx:\d+/);

    // A chat of the window goes to Web DevTools, and back.
    const id = await app.call<string>('chats.create', { folder: path.join(import.meta.dir, '../..'), title: `Goes ${name}`, agent: 'base.custom' });
    await app.call('chats.send', { chat: id, text: 'remember' });
    await until('the answer', async () => (await app.states())['base.chats'].some((c: any) => c.id === id && c.status === 'idle'));
    const link = await app.call<string>('chats.offer', { chat: id });
    const paste = (at: typeof ours, text: string) => at.evaluate((field, data) => { const clip = new DataTransfer(); clip.setData('text/plain', data); field.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clip, bubbles: true, cancelable: true })); }, text);
    await paste(theirs, link);
    await panel.getByText(`Goes ${name}`).first().waitFor();
    await until('it has left', async () => !(await app.states())['base.chats'].some((c: any) => c.id === id));
    await shot('moved');
    const key = /"token":"(\w+)"/.exec(await (await fetch(`${url}/__vibeness/panel`)).text())![1]!;
    const tools = new Remote(`${url}/__vibeness`, key);
    const mine = (await until('the chat there', async () => (await tools.states())['base.chats'].find((c: any) => c.title === `Goes ${name}`))) as { id: string };
    await paste(ours, await tools.call<string>('chats.offer', { chat: mine.id }));
    await page.locator('.desk-title').getByText(`Goes ${name}`).waitFor();
    await until('it is back', async () => (await app.states())['base.chats'].some((c: any) => c.title === `Goes ${name}`));
    await ours.fill('remember');
    await ours.press('Enter');
    // The agent still knows what was said at the beginning.
    await page.getByRole('log').getByText(/remember.*remember/).waitFor();

    // The tool of this project: what runs, and a sandbox.
    await panel.getByRole('button', { name: /^Tools/ }).click();
    await panel.getByText('Runs your code').waitFor();
    await shot('tool');
    expect(problems).toEqual([]);
    await context.close();
    await browser.close();
  }, 90_000);

// On Linux, a page behind the proxy sometimes never finishes loading under Bun after another browser has gone. See "Not solved" in docs/FEATURES.md.
test.skipIf(process.platform === 'linux')('a question can be answered in the panel, and the mode be chosen', async () => {
  const browser = await webkit.launch();
  const page = await browser.newPage({ viewport: { width: 1500, height: 860 } });
  page.setDefaultTimeout(20_000);
  await withPanel(page);
  await page.goto(`${url}/#dev`);
  const panel = page.frameLocator('iframe[title=Vibeness]');
  const field = panel.getByRole('textbox', { name: 'Message' });
  await field.waitFor();
  await panel.locator('.choices').getByRole('button', { name: /^Model/ }).click();
  await panel.getByRole('button', { name: /^Permission mode/ }).click();
  await panel.getByRole('menuitemradio', { name: 'FREE' }).click();
  await field.fill('settings');
  await field.press('Enter');
  await panel.getByRole('log').getByText(/ free$/).waitFor();
  await field.fill('ask');
  await field.press('Enter');
  await panel.locator('.dt-perm-card').getByRole('button', { name: 'Allow' }).click();
  await panel.getByText('You said yes').waitFor();
  await browser.close();
}, 40_000);

test('what lies over the window is in the middle of what Web DevTools leave of it', async () => {
  const browser = await webkit.launch();
  const page = await browser.newPage({ viewport: { width: 1500, height: 860 } });
  page.setDefaultTimeout(20_000);
  await withPanel(page);
  await page.goto(`${url}/#dev`);
  const panel = page.frameLocator('iframe[title=Vibeness]');
  const middle = async () => {
    const [box, room] = [(await page.locator('.search').boundingBox())!, await page.evaluate(() => document.body.getBoundingClientRect().toJSON() as DOMRect)];
    return { off: Math.round(Math.abs(box.x + box.width / 2 - (room.left + room.right) / 2)), width: Math.round(room.width) };
  };
  for (const side of ['right', 'left', null]) {
    await panel.getByRole('button', { name: 'Layout' }).click();
    await panel.getByRole('menuitemradio', { name: side ? `Dock ${side}` : 'Floating window' }).click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: 'Search' }).click();
    await page.locator('.search').waitFor();
    if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `dev-over-${side}.png`) });
    const { off, width } = await middle();
    expect(off).toBeLessThanOrEqual(1);
    expect(width < 1500).toBe(side !== null);
    await page.keyboard.press('Escape');
  }
  await browser.close();
}, 60_000);

test('a sandbox leaves Web DevTools as they are, and a second dev takes nothing away', async () => {
  const key = async () => /"token":"(\w+)"/.exec(await (await fetch(`${url}/__vibeness/panel`)).text())![1]!;
  const tools = new Remote(`${url}/__vibeness`, await key());
  const [one, two] = await Promise.all([tools.call<string>('dev.sandbox', { anew: false }), tools.call<string>('dev.sandbox', { anew: false })]);
  expect(one).toBe(two);
  const sandbox = new Remote(new URL(one).origin, 'dev');
  expect((await sandbox.states())['base.chats'].map((c: any) => c.title)).toContain('Explain the cart');
  // The panel still knows where the code is.
  const stack = `x@${url}/built/${(await app.states())['base.features'].find((f: any) => f.id === 'desktop').hash}/ui.js:900:20`;
  await until('the line', async () => /^app\//.test((await tools.call<any[]>('page.locate', { stacks: [{ name: '', stack }] }))[0]?.file));

  const start = (...args: string[]) => Bun.spawnSync(['bun', path.join(import.meta.dir, '../scripts/dev.ts'), ...args], { env: { ...process.env, VIBENESS_HOME: path.join(folder, 'usual') }, stderr: 'pipe' });
  expect(start('--port', String(port), '--home', path.join(folder, 'other')).stderr.toString()).toContain('is taken');
  expect(start('--port', String(await freePort()), '--home', path.join(folder, 'dev')).stderr.toString()).toContain('Another Vibeness');
  expect((await fetch(`${url}/assets/shared/react.js`)).ok).toBe(true);
  expect(existsSync(path.join(folder, 'dev/release.json'))).toBe(true);
}, 40_000);
