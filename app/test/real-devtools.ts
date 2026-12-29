/**
 * What a real agent does in Web DevTools, by hand: `bun run real:devtools [claude|codex|antigravity] [<model>]`. It uses your login
 * and a little of your limit.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { statusOf } from '../src/base/chat.ts';
import { copySite, startSite, withPanel } from './devtools.ts';
import { chatOf, drop, Remote, temp, textOf, until } from './help.ts';

const [, , agent = 'claude', model] = process.argv;
const folder = temp();
const home = path.join(folder, 'home');
const project = copySite();
const say = (what: string, ok: boolean, more = '') => console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}: ${more.replace(/\s+/g, ' ').slice(0, 1_800)}`);
const git = (...args: string[]) => execFileSync('git', ['-C', project, '-c', 'user.name=x', '-c', 'user.email=x@example.com', ...args]);
git('init', '-q');
git('add', '-A');
git('commit', '-qm', 'x');
const site = await startSite(await buildRelease(path.join(folder, 'r'), '1'), home, project, path.join(folder, 'desktop'));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1300, height: 860 } });
  await withPanel(page);
  await page.goto(`${site.url}/shop.html`);
  const panel = page.frameLocator('iframe[title=Vibeness]');
  const field = panel.getByRole('textbox', { name: 'Message' });
  await field.waitFor();
  const core = new Remote(site.core, site.token);
  // A page may only choose what the agent offers.
  if (model) await core.call('agents.ask', { agent: `${agent}.agent` });
  let count = 0;
  /** In a chat that the panel shows, with every question allowed by a click in the frame. */
  const ask = async (text: string) => {
    const chat = await core.call<string>('chats.create', { folder: project, title: `t${++count}`, agent: `${agent}.agent`, ...(model && { wants: { model } }) });
    await until('the chat in the list', async () => {
      await panel.locator('.pan-title').click();
      return panel.getByText(`t${count}`, { exact: true }).last().click({ timeout: 1_000 }).then(() => true, () => false);
    });
    await field.fill(text);
    await field.press('Enter');
    let asked = 0;
    await until('the end of the turn', async () => {
      const now = chatOf(home, chat);
      if (now.asks.length > 0) {
        // A long one has to be read to its end.
        await panel.frameLocator('iframe[title=Permission]').locator('pre, b').evaluateAll((all) => all.forEach((e) => (e.scrollTop = e.scrollHeight))).catch(() => {});
        await Bun.sleep(900);
        await panel.frameLocator('iframe[title=Permission]').locator('button.ds-btn-primary').first().click({ timeout: 5_000 }).then(() => asked++, () => {});
      }
      return now.messages.length > 1 && ['idle', 'failed'].includes(statusOf(now));
    }, 150_000).catch(async (error) => {
      const now = chatOf(home, chat);
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `real-${agent}-late.png`) });
      throw new Error(`${error.message}, ${statusOf(now)}, asked ${asked}, asks ${JSON.stringify(now.asks).slice(0, 600)}, last ${JSON.stringify(now.messages.at(-1)?.parts.slice(-2)).slice(0, 600)}`);
    });
    const now = chatOf(home, chat);
    const calls = now.messages.flatMap((m) => m.parts).flatMap((p) => (p.type === 'tool' ? [p.name ?? p.title] : []));
    return { said: now.messages.at(-1)?.error ?? textOf(now), calls, asked };
  };
  const tests: Record<string, () => Promise<void>> = {
    async 'it clicks in the page without a question'() {
      const { said, calls, asked } = await ask('Click "Add to cart" twice in the page I have open. Then tell me how many are in the cart, as a number only.');
      say('it clicks in the page without a question', /2/.test(said) && asked === 0, `${said} | asked ${asked} | ${calls}`);
    },
    async 'it changes the page, and one click takes that back'() {
      const { said, asked } = await ask('Change the heading of this page to "A better shop" in the source, wait until the page has it, and say done.');
      const isThere = await page.getByText('A better shop').isVisible();
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `real-${agent}-changed.png`) });
      await panel.getByRole('button', { name: 'Undo' }).first().click();
      await page.getByRole('heading', { name: 'A shop' }).waitFor({ timeout: 10_000 });
      say('it changes the page, and one click takes that back', isThere, `${said} | asked ${asked}`);
    },
    async 'it writes a tool that works'() {
      const { said, asked } = await ask('Make a small devtool for this project: a button "Red" that makes the background of the page red. Local, only for me.');
      const where = ['.vibeness/local/features', '.vibeness/features'].flatMap((at) => (existsSync(path.join(project, at)) ? readdirSync(path.join(project, at)).map((id) => `${at}/${id}`) : [])).filter((at) => existsSync(path.join(project, at, 'ui.tsx')) && readFileSync(path.join(project, at, 'ui.tsx'), 'utf8').includes('Red'));
      await panel.getByRole('button', { name: /^Tools/ }).first().click();
      await panel.getByRole('button', { name: 'Red', exact: true }).click({ timeout: 10_000 });
      const color = await page.evaluate(() => [document.documentElement, document.body].map((e) => getComputedStyle(e).backgroundColor).join());
      if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, `real-${agent}-tool.png`) });
      say('it writes a tool that works', /255, 0, 0|2[0-9]{2}, \d+, \d+/.test(color), `${where} | ${color} | asked ${asked} | ${said}`);
    },
  };
  for (const [name, run] of Object.entries(tests).filter(([name]) => name.includes(process.argv[4] ?? ''))) await run().catch((error) => say(name, false, String(error)));
} finally {
  await browser.close();
  site.stop();
  await Bun.sleep(500);
  drop(folder);
  drop(project);
  process.exit(0);
}
