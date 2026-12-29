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
  await wait(2_300);
  await click(page.getByRole('button', { name: 'Settings', exact: true }));
  await wait(400);
  await click(page.getByRole('navigation', { name: 'Settings' }).getByRole('button', { name: 'Features' }));
  await wait(700);
  await click(page.getByRole('button', { name: 'Needs attention' }));
  const approve = page.getByRole('button', { name: 'Approve', exact: true });
  await approve.waitFor();
  await approve.evaluate((at) => at.scrollIntoView({ block: 'center', behavior: 'smooth' }));
  await wait(1_300);
  await click(approve);
  await until('the cat', async () => (await core.states())['base.features']?.some?.((f: { id: string; on: boolean; needs: unknown }) => f.id === 'desk-cat' && f.on && !f.needs));
  await wait(1_100);
  await click(page.getByRole('button', { name: 'Close the settings' }));
  await page.locator('.desk-cat').waitFor();
  await wait(2_600);
  await click(field);
  await type(NEXT);
  await wait(300);
  await page.keyboard.press('Enter');
  await wait(800);
  await answered();
  await wait(3_500);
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
