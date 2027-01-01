/**
 * Films the demo of the site, with the Vibeness on the disk: `bun run --cwd apps/site demo [--out <folder>]`. The agent is a pretended one
 * (`agent.mjs`), as on the pictures. What it writes (`cat/`) is a real tool, and everything around it is Vibeness as it is.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { $ } from 'bun';
import { chromium, type Locator } from 'playwright';
import { buildRelease } from '../../../app/scripts/release.ts';
import { Program } from '../../../app/src/program/program.ts';
import { freePort, Remote, until } from '../../../app/test/help.ts';

const WISH = '/vibe Give yourself a cat above the message field. It sleeps while you are idle, and types while you work.';
const NEXT = 'Write a haiku about your new cat.';
const BUG = 'The cart counts shipping for every item. Find out why, and fix it.';
const WORDS = 'And write two sentences about shipping for the shop.';
const at = process.argv.indexOf('--out');
const out = at === -1 ? path.join(import.meta.dir, '../public') : path.resolve(process.argv[at + 1]!);
const folder = mkdtempSync(path.join(os.tmpdir(), 'vibeness-film-'));
const [bin, home, frames] = ['bin', 'home', 'frames'].map((name) => path.join(folder, name)) as [string, string, string];
for (const one of [out, bin, home, frames]) mkdirSync(one, { recursive: true });
const ffmpeg = Bun.which('ffmpeg');
if (!ffmpeg) throw new Error('It needs ffmpeg');
const script = (name: string, text: string) => writeFileSync(path.join(bin, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
script('claude', `echo '{"loggedIn":true}'`);
script('claude-agent-acp', `exec node "${path.join(import.meta.dir, 'agent.mjs')}"`);
script('codex', `echo 'Logged in using ChatGPT'`);
script('codex-acp', `exec node "${path.join(import.meta.dir, 'agent.mjs')}" codex`);
/** Where new chats begin, as the first steps offer it. */
const project = path.join(home, 'Vibeness');
mkdirSync(project);
writeFileSync(path.join(project, 'cart.ts'), `const SHIPPING = 5;\n\nexport const total = (items: Array<{ price: number }>) =>\n  items.reduce((sum, item) => sum + item.price + SHIPPING, 0);\n`);
await $`git init -q -b main && git add -A && git -c user.name=Ann -c user.email=ann@example.com commit -qm first`.cwd(project);
for (const name of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME']) delete process.env[name];
Object.assign(process.env, { HOME: home, PATH: `${bin}${path.delimiter}${process.env.PATH}` });

const program = new Program({ home: path.join(home, '.vibeness'), release: await buildRelease(path.join(folder, 'release'), '1.0.0'), port: await freePort(), unsigned: true });
await program.start();
const core = new Remote(program.url, program.token);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 750 }, deviceScaleFactor: 1.6 });
page.setDefaultTimeout(15_000);
// A film of a page has no pointer.
await page.addInitScript(() =>
  addEventListener('DOMContentLoaded', () => {
    const pointer = document.createElement('div');
    pointer.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24"><path d="M5 2.5v17l4.6-4.4 3 6.6 2.9-1.3-3-6.4h6.4z" fill="#fff" stroke="#1b1b22" stroke-width="1.4"/></svg>';
    pointer.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;pointer-events:none;transform:translate(615px,597px)';
    document.documentElement.append(pointer);
    addEventListener('mousemove', (e) => (pointer.style.transform = `translate(${e.clientX - 5}px,${e.clientY - 3}px)`), true);
  }),
);
let mouse = { x: 620, y: 600 };
const wait = (ms: number) => page.waitForTimeout(ms);
const click = async (what: Locator) => {
  await what.waitFor();
  const box = (await what.boundingBox())!;
  const to = { x: box.x + Math.min(box.width / 2, 160), y: box.y + box.height / 2 };
  for (let n = 1; n <= 24; n++) {
    const part = (1 - Math.cos((n / 24) * Math.PI)) / 2;
    await page.mouse.move(mouse.x + (to.x - mouse.x) * part, mouse.y + (to.y - mouse.y) * part);
    await wait(14);
  }
  mouse = to;
  await wait(160);
  await page.mouse.click(to.x, to.y);
};
const type = (text: string) => page.keyboard.type(text, { delay: 30 });
const answered = () => until('the answer', async () => (await core.states())['base.chats'][0]?.status === 'idle', 40_000);
const field = page.getByRole('textbox', { name: 'Message' });

const taken: Array<{ file: string; at: number }> = [];
const film = await page.context().newCDPSession(page);
film.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
  const file = path.join(frames, `${taken.length}.jpg`);
  writeFileSync(file, Buffer.from(data, 'base64'));
  taken.push({ file, at: metadata.timestamp! });
  void film.send('Page.screencastFrameAck', { sessionId });
});
try {
  await page.goto(`${program.url}/#${program.token}`);
  await page.getByText('Ready').first().waitFor();
  await film.send('Page.startScreencast', { format: 'jpeg', quality: 95 });
  await wait(1_200);
  await click(page.locator('.first-agents button').filter({ hasText: 'Claude Code' }));
  await wait(500);
  await wait(700);
  await click(page.getByRole('button', { name: 'Start', exact: true }));
  await wait(700);
  await click(field);
  await type(WISH);
  await wait(600);
  await page.keyboard.press('Enter');
  await wait(1_000);
  await answered();
  const card = page.getByRole('region', { name: 'Feature Desk cat' });
  await card.waitFor();
  await wait(2_400);
  await click(card.getByRole('button', { name: 'Turn on' }));
  await page.locator('.desk-cat').waitFor();
  await wait(2_600);
  await click(field);
  await type(NEXT);
  await wait(300);
  await page.keyboard.press('Enter');
  await wait(800);
  await answered();
  await wait(1_800);
  // Another maker gets other work, and both are watched side by side.
  await click(page.getByRole('button', { name: 'New chat', exact: true }).first());
  await wait(400);
  await click(page.getByRole('button', { name: /^Agent: Claude Code/ }));
  await wait(400);
  await click(page.getByRole('menuitemradio', { name: /^Codex/ }));
  await wait(300);
  await click(field);
  await type(BUG);
  await wait(300);
  await page.keyboard.press('Enter');
  await wait(1_200);
  const cat = page.locator('[data-row]').filter({ hasText: 'Give yourself a cat' });
  await click(cat.getByRole('button', { name: 'More options' }));
  await wait(300);
  await click(page.getByRole('menuitem', { name: 'Open beside' }));
  await page.locator('.desk-pane').nth(1).waitFor();
  await type(WORDS);
  await wait(200);
  await page.keyboard.press('Enter');
  await until('both answers', async () => (await core.states())['base.chats'].every((c: { status: string }) => c.status === 'idle'), 40_000);
  await wait(900);
  await click(page.locator('.chg header > button').first());
  await wait(300);
  await click(page.locator('.chg-file button').first());
  await wait(3_800);
  const end = Date.now() / 1000;
  await film.send('Page.stopScreencast');
  const list = taken.map(({ file, at }, i) => `file '${file}'\nduration ${Math.max(0.001, (taken[i + 1]?.at ?? end) - at).toFixed(4)}`).join('\n');
  writeFileSync(path.join(folder, 'list'), `${list}\nfile '${taken.at(-1)!.file}'\n`);
  await $`${ffmpeg} -y -v error -f concat -safe 0 -i ${path.join(folder, 'list')} -vf ${'scale=1920:1200:flags=lanczos,fps=30,format=yuv420p'} -c:v libx264 -preset slow -crf 23 -movflags +faststart ${path.join(out, 'demo.mp4')}`;
  console.log(`${path.join(out, 'demo.mp4')}, ${Math.round(end - taken[0]!.at)} s`);
} catch (error) {
  console.error(error);
  await page.screenshot({ path: path.join(out, 'trouble.png') });
  process.exitCode = 1;
}
await browser.close();
await program.stop();
rmSync(folder, { recursive: true, force: true });
process.exit();
