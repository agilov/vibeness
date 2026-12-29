/** Takes the pictures of the site, with the Vibeness on the disk and pretended agents: `bun run --cwd apps/site picture`. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { buildRelease } from '../../../app/scripts/release.ts';
import { Program } from '../../../app/src/program/program.ts';
import { freePort, Remote, repository, until } from '../../../app/test/help.ts';

const PUBLIC = path.join(import.meta.dir, '../public');
const folder = mkdtempSync(path.join(os.tmpdir(), 'vibeness-site-'));
const bin = path.join(folder, 'bin');
mkdirSync(bin);
for (const [file, name] of [['claude', ''], ['codex', ''], ['agy', 'agy'], ['claude-agent-acp', 'claude'], ['codex-acp', 'codex']] as const)
  writeFileSync(path.join(bin, file), name ? `#!/bin/sh\nexec node "${path.join(import.meta.dir, 'agent.mjs')}" ${name}\n` : '#!/bin/sh\necho 1.0.0\n', { mode: 0o755 });
for (const name of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME']) delete process.env[name];
Object.assign(process.env, { HOME: folder, PATH: `${bin}${path.delimiter}${process.env.PATH}` });

const shop = repository(path.join(folder, 'acme-shop'), {
  'src/cart.ts': "import type { Line } from './types';\n\nexport function totalOf(lines: Line[], share: number): number {\n  const sum = lines.reduce((all, line) => all + line.cents * line.count, 0);\n  return sum * (1 - share);\n}\n",
  'src/tax.ts': 'export const taxOf = (cents: number) => cents * 0.2;\n',
});
const release = await buildRelease(path.join(folder, 'release'), '1.0.0');
const program = new Program({ home: path.join(folder, 'home'), release, port: await freePort(), unsigned: true });
await program.start();
const core = new Remote(program.url, program.token);
await core.call('profiles.change', { id: 'default', name: 'Work', folder: shop });
const chat = async (title: string, agent: string, text: string) => {
  const id = await core.call<string>('chats.create', { folder: shop, title, agent: `${agent}.agent` });
  await core.call('chats.send', { chat: id, text });
  await until(title, async () => (await core.states())['base.chats'].some((c: { id: string; status: string }) => c.id === id && c.status === 'idle'), 15_000);
};
await chat('Compare payment providers', 'antigravity', 'Compare them');
await chat('Speed up the product page', 'codex', 'Make it faster');
await chat('Import last year’s orders', 'claude', 'Import them');
await chat('Wrong total with a discount', 'claude', 'With SPRING10 the cart shows $40.480000000000004. Find out why, and fix it.');
await core.call('tasks.add', { folder: shop, title: 'Round tax in one place', brief: 'Work out the tax with one helper.', scope: 'src/tax.ts', agent: 'Codex' });
await core.call('tasks.start', { id: 'T1' });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 680 }, deviceScaleFactor: 2 });
page.setDefaultTimeout(6_000);
await page.addInitScript(() => localStorage.setItem('vibeness:sidebar', '{"agent":true}'));
await page.goto(`${program.url}/#${program.token}`);
await page.locator('[data-row]').filter({ hasText: 'Wrong total' }).first().click();
await page.locator('.chg').waitFor();
await page.getByRole('button', { name: /^Show the panels/ }).click();
await page.getByRole('region', { name: 'Panels' }).getByRole('button', { name: /^Tasks/ }).click();
await page.getByText('Round tax in one place').last().click();
await page.waitForTimeout(700);
const png = await page.screenshot();

const url = (type: string, bytes: Buffer) => `data:${type};base64,${bytes.toString('base64')}`;
const blank = await browser.newPage();
const webp = await blank.evaluate(async (src) => {
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
  canvas.getContext('2d')!.drawImage(image, 0, 0);
  return canvas.toDataURL('image/webp', 0.88).split(',')[1]!;
}, url('image/png', png));
writeFileSync(path.join(PUBLIC, 'app.webp'), Buffer.from(webp, 'base64'));

/** What other sites show for a link to this one, and what a phone shows for it on its first screen. */
const card = async (width: number, height: number, html: string, file: string) => {
  const at = await browser.newPage({ viewport: { width, height } });
  await at.setContent(`<style>@font-face { font-family: Saira; font-weight: 100 900; src: url(${url('font/woff2', readFileSync(path.join(PUBLIC, 'saira.woff2')))}); }
    body { margin: 0; width: ${width}px; height: ${height}px; display: flex; align-items: center; justify-content: center; gap: 60px; background: linear-gradient(#fff8ec, #f3e1c7); font-family: Saira; }
    h1 { margin: 0; color: #3b0b13; font-size: 88px; font-weight: 650; line-height: 1; letter-spacing: -.025em; } em { color: #b82432; font-style: normal; } p { margin: 28px 0 0; color: #6d4038; font-size: 30px; } div { width: 640px; }</style>${html}`);
  await at.waitForTimeout(200);
  await at.screenshot({ path: path.join(PUBLIC, file) });
};
const logo = url('image/svg+xml', readFileSync(path.join(PUBLIC, 'logo.svg')));
await card(1200, 630, `<div><h1>Not another harness. <em>Freedom.</em></h1><p>One app for the coding agents you already use.</p></div><img width="330" src="${logo}">`, 'og.png');
await card(180, 180, `<img width="128" src="${logo}">`, 'apple-touch-icon.png');
await browser.close();
await program.stop();
rmSync(folder, { recursive: true, force: true });
process.exit(0);
