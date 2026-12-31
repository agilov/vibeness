/**
 * A plan, comments on it, and a yes, with a real agent and in the window, by hand: `bun test/real-plan.ts [claude|codex|antigravity] [<model>]`. It uses
 * your login and a little of your limit. `SHOTS=<folder>` keeps pictures.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { statusOf } from '../src/base/chat.ts';
import { Program } from '../src/program/program.ts';
import { chatOf, drop, freePort, releases, Remote, temp, textOf, until } from './help.ts';

const [, , agent = 'claude', model] = process.argv;
const folder = temp();
const home = path.join(folder, 'home');
writeFileSync(path.join(folder, 'sum.js'), 'export const sum = (a, b) => a + b;\n');
const { one } = await releases(folder);
const program = new Program({ unsigned: true, home, release: one, port: await freePort(), log: (t) => console.log('[program]', t) });
await program.start();
const core = new Remote(program.url, program.token);
const browser = await chromium.launch();
const say = (what: string, ok: boolean, more = '') => console.log(`${ok ? 'ok  ' : 'FAIL'} ${agent}: ${what} ${more}`);
let id = '';
try {
  const wants = { ...(agent === 'codex' ? { collaboration_mode: 'plan' } : { mode: 'plan' }), ...(model && { model }) };
  id = await core.call<string>('chats.create', { folder, title: 'Plan', agent: `${agent}.agent`, wants });
  const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  await page.goto(`${program.url}/#${program.token}`);
  await page.getByRole('button', { name: 'idle Plan', exact: true }).click();
  await core.call('chats.send', { chat: id, text: 'Plan how to add a function `product` and one test for it to this tiny project. Ask no questions, look at sum.js only, keep the plan to five lines, and present the plan for my approval.' });
  const plan = page.locator('.feed-plan');
  const shot = async (name: string) => void (process.env.SHOTS && (await page.screenshot({ path: path.join(process.env.SHOTS, `real-plan-${agent}-${name}.png`) })));
  for (const comment of ['Name the function `times` instead.', 'Use node:test, in a file named times.test.js.']) {
    await plan.waitFor({ timeout: 90_000 });
    await page.waitForTimeout(300);
    await plan.getByRole('button', { name: /^Comment on/ }).nth(1).click();
    await page.keyboard.type(comment);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
    await shot(comment.includes('node:test') ? 'second' : 'first');
    const words = async () => (await plan.locator('.feed-plan-said').allInnerTexts()).join('\n');
    const before = await words();
    const wanted = comment.includes('node:test') ? /times\.test\.js/ : /times/;
    await plan.getByRole('button', { name: 'Send 1 comment' }).click();
    await until('another plan', async () => (await plan.count()) > 0 && ![before, ''].includes(await words()) && !(await plan.locator('.feed-plan-comment').count()), 90_000);
    const errors = chatOf(home, id).messages.flatMap((m) => m.error ?? []);
    say('a plan that follows the comment', errors.length === 0 && wanted.test(await words()), errors.join(' '));
  }
  await shot('last');
  say('nothing is done before the yes', !existsSync(path.join(folder, 'times.test.js')) && !readFileSync(path.join(folder, 'sum.js'), 'utf8').includes('times'));
  console.log('     answers:', (await page.locator('.feed-plan > footer button').allInnerTexts()).join(' | '));
  await plan.getByRole('button', { name: /^Yes, (begin|implement this plan|manually approve edits)/ }).click();
  await until('the beginning', () => statusOf(chatOf(home, id)) !== 'asks' && (agent !== 'antigravity' || statusOf(chatOf(home, id)) === 'working'), 15_000);
  await until('the work', async () => {
    const chat = chatOf(home, id);
    const [ask] = chat.asks;
    if (ask) await core.call('chats.answer', { chat: id, rpc: ask.rpc, option: ask.options.find((o) => o.kind === 'allow_once')?.id ?? null });
    return statusOf(chat) === 'idle';
  }, 120_000);
  say('the work after the yes', existsSync(path.join(folder, 'times.test.js')) && readFileSync(path.join(folder, 'sum.js'), 'utf8').includes('times'), `${readdirSync(folder)} ${JSON.stringify(readFileSync(path.join(folder, 'sum.js'), 'utf8'))} ${JSON.stringify(textOf(chatOf(home, id)).slice(-160))}`);
} catch (error) {
  say(String(error), false);
  if (id) console.log(JSON.stringify(chatOf(home, id).messages.map((m) => [m.role, m.error, m.stopped, m.parts.map((p) => (p.type === 'text' ? p.text.slice(0, 200) : p.type === 'tool' ? `${p.name} ${p.title}` : p.type))])).slice(0, 3_000));
} finally {
  await browser.close();
  await program.stop();
  drop(folder);
  process.exit(0);
}
