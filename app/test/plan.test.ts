/** A plan is a document that the user comments on before the agent begins. */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import { piecesOf } from '../src/window/markdown.tsx';
import { AGENT, chatOf, drop, releases, startCore, statusIn, temp, textOf, until } from './help.ts';

const SHOTS = process.env.SHOTS;
let folder: string;
let release: string;
let browser: Browser;
beforeAll(async () => {
  ({ one: release } = await releases((folder = temp())));
  browser = await chromium.launch();
}, 30_000);
afterAll(async () => {
  await browser.close();
  drop(folder);
});
const begin = async (name: string) => {
  const home = path.join(folder, name);
  const running = await startCore({ release, home, agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'] } });
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  page.setDefaultTimeout(5_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  const open = async (title: string) => {
    await page.goto(`${running.url}/#owner`);
    await page.getByRole('button', { name: new RegExp(`^(idle|asks|working) ${title}$`) }).click();
  };
  const shot = async (what: string) => void (SHOTS && (await page.screenshot({ path: path.join(SHOTS, `plan-${what}.png`) })));
  const end = async () => {
    await page.close();
    await running.stop();
  };
  return { ...running, home, page, problems, open, shot, end };
};

test('a plan falls into pieces, and nothing of it is lost', () => {
  const plan = '# Title\n\nSome words\nin two lines.\n\n1. One\n   - inner\n\n   ```sh\n   ls\n   ```\n2. Two\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n```ts\n\nx\n```\n<!-- note -->\n';
  expect(piecesOf(plan)).toEqual(['# Title', 'Some words\nin two lines.', '1. One\n   - inner\n\n   ```sh\n   ls\n   ```', '2. Two', '| a | b |\n| - | - |\n| 1 | 2 |', '```ts\n\nx\n```', '<!-- note -->']);
  expect(piecesOf('  - a\n    b\n  - c')).toEqual(['- a\n  b', '- c']);
  // A sentence in each line is a list without its signs, and words that go on in the next line are not.
  expect(piecesOf('Add `a`.\nTest it.\nRun **all.**')).toEqual(['Add `a`.', 'Test it.', 'Run **all.**']);
  expect(piecesOf('Title: Add `a`\nSummary: More.\n**Test:** One')).toHaveLength(3);
  expect(piecesOf('')).toEqual([]);
});

test('comments go to the agent with a no, and the next plan says what is new in it', async () => {
  const { owner, home, page, problems, open, shot, end } = await begin('asks');
  const chat = await owner.call<string>('chats.create', { folder: home, title: 'Shop' });
  await owner.call('chats.send', { chat, text: 'propose' });
  await until('the question', () => statusIn(home, chat) === 'asks');
  await open('Shop');
  const plan = page.getByRole('region', { name: 'Approve Plan' });
  // Where a link leads is said, and so is what else the agent has sent.
  await plan.getByText('/elsewhere/shop.js').waitFor();
  await plan.getByText('planFilePath: /plans/one.md').waitFor();
  expect(await plan.getByRole('button', { name: /^Send/ }).count()).toBe(0);

  await plan.getByRole('button', { name: 'Comment on 3' }).click();
  await page.keyboard.type('Only the prices');
  await page.keyboard.press('Enter');
  await plan.getByRole('button', { name: 'Send 1 comment' }).waitFor();
  // Leaving the field with Escape stops nobody.
  await plan.getByRole('button', { name: 'Comment on 2' }).click();
  await page.keyboard.press('Escape');
  expect(statusIn(home, chat)).toBe('asks');
  // Only what is selected is meant.
  await plan.getByText('npm test').dblclick();
  await plan.getByRole('button', { name: 'Comment on 4' }).click();
  await page.keyboard.type('And lint');
  await page.keyboard.press('Enter');
  await plan.getByRole('button', { name: 'Change the comment' }).first().click();
  await page.keyboard.type(', please');
  await page.keyboard.press('Enter');
  await shot('comments');
  // They are still there after the page was loaded again.
  await page.reload();
  await plan.getByRole('button', { name: 'Send 2 comments' }).click();

  await until('the next plan', () => chatOf(home, chat).messages.length === 3 && statusIn(home, chat) === 'asks');
  const { messages } = chatOf(home, chat);
  expect(textOf(chatOf(home, chat), 1)).toBe('Then not.');
  const said = textOf(chatOf(home, chat), 2);
  expect(said).toStartWith('My comments on the plan:\n\n> 2. Change it\n\nOnly the prices, please\n\n> ');
  expect(said).toContain('\n\nAnd lint\n\nChange the plan accordingly');
  expect(messages[1]!.error).toBeUndefined();
  await plan.getByText('1 change since your comments').waitFor();
  expect(await plan.locator('[data-new]').innerText()).toContain('Change it with care');
  expect(await plan.getByRole('button', { name: /^Send/ }).count()).toBe(0);
  await shot('changed');
  await plan.getByRole('button', { name: 'Allow', exact: true }).click();
  await until('the work', () => textOf(chatOf(home, chat), 3) === 'I begin.');
  await plan.waitFor({ state: 'detached' });
  expect(problems).toEqual([]);
  await end();
}, 40_000);

test('Antigravity asks nothing: its document waits, and a yes ends the planning', async () => {
  const { owner, home, page, problems, open, shot, end } = await begin('agy');
  const brain = path.join(folder, '.gemini/antigravity-cli/brain/1');
  mkdirSync(brain, { recursive: true });
  const file = path.join(brain, 'implementation_plan.md');
  const chat = await owner.call<string>('chats.create', { folder: home, title: 'Doc', agent: 'antigravity.agent' });
  const idle = (messages: number) => until(`${messages} messages`, () => chatOf(home, chat).messages.length === messages && statusIn(home, chat) === 'idle');
  await owner.call('chats.send', { chat, text: `document ${file}` });
  await idle(2);
  await open('Doc');
  const plan = page.getByRole('region', { name: 'Approve the plan of Antigravity?' });
  await plan.getByText('First thing').waitFor();
  await plan.getByRole('button', { name: 'Comment on 2' }).click();
  await page.keyboard.type('Why?');
  await page.keyboard.press('Enter');
  await shot('antigravity');
  // With only a comment, it hears what the user has said, and has nothing to allow.
  await plan.getByRole('button', { name: 'Send 1 comment' }).click();
  await until('its answer', () => statusIn(home, chat) === 'asks');
  await owner.call('chats.stop', { chat });
  await idle(4);
  await plan.waitFor({ state: 'detached' });

  await owner.call('chats.send', { chat, text: `document ${file} idea` });
  await idle(6);
  await plan.getByText('1 change since your comments').waitFor();
  await plan.getByRole('button', { name: 'Yes, begin' }).click();
  await idle(8);
  expect(textOf(chatOf(home, chat), 6)).toBe('The plan is approved. Begin with the work.');

  await owner.call('chats.send', { chat, text: `document ${file}` });
  await idle(10);
  await plan.getByRole('button', { name: 'Not now' }).click();
  await plan.waitFor({ state: 'detached' });
  // A file from elsewhere is none of its documents.
  const other = path.join(folder, 'secret.md');
  await owner.call('chats.send', { chat, text: `document ${other}` });
  await idle(12);
  expect(await owner.call('antigravity.plan', { chat })).toBeNull();
  expect(problems).toEqual([]);
  await end();
}, 40_000);
