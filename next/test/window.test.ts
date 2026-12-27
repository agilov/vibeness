import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chromium, type Browser, type Page } from 'playwright';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Program } from '../src/program/program.ts';
import { startSite, SITE } from './devtools.ts';
import { AGENT, drop, freePort, releases, startCore, temp, writeFeature } from './help.ts';

/** Pictures go here when it is set. */
const SHOTS = process.env.SHOTS;
let folder: string;
let one: string;
let two: string;
let browser: Browser;

beforeAll(async () => {
  folder = temp();
  ({ one, two } = await releases(folder));
  browser = await chromium.launch();
}, 30_000);
afterAll(async () => {
  await browser.close();
  drop(folder);
});

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

async function open(url: string) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 760 } });
  page.setDefaultTimeout(3_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !m.text().includes('ERR_') && problems.push(m.text()));
  await page.goto(url);
  return { page, problems };
}

test('the desktop: chat, tasks, features, a change of the core', async () => {
  const home = path.join(folder, 'desktop');
  const program = new Program({ home, release: one, port: await freePort(), agent: AGENT });
  await program.start();
  const { page, problems } = await open(`${program.url}/#${program.token}`);
  const send = async (text: string) => {
    await page.getByLabel('Message', { exact: true }).fill(text);
    await page.keyboard.press('Enter');
  };
  const feed = page.getByRole('log');

  await send('count 250 8');
  await feed.getByText('1 2 3').waitFor();
  // The window is not loaded again, and what is being typed stays.
  await page.evaluate(() => void ((window as any).same = true));
  await page.getByLabel('Message', { exact: true }).fill('a draft');
  expect(await program.use(two)).toBe(true);
  await feed.getByText('249 250').waitFor();
  expect((await feed.locator('article').last().innerText()).trim()).toBe(Array.from({ length: 250 }, (_, i) => i + 1).join(' '));
  expect(await page.evaluate(() => (window as any).same)).toBe(true);
  expect(await page.getByLabel('Message', { exact: true }).inputValue()).toBe('a draft');

  await send('ask');
  await shot(page, 'asks');
  await page.getByRole('button', { name: 'Allow' }).click();
  await feed.getByText('You said yes').waitFor();

  await send('tool tasks_propose {"title":"Tidy the shed","brief":"hello"}');
  await page.getByRole('button', { name: 'Tasks, 1' }).click();
  await page.getByRole('button', { name: 'Start' }).click();
  await page.getByRole('button', { name: 'Open chat' }).click();
  await page.getByText('This chat works on the task').waitFor();
  await shot(page, 'task');
  await page.getByRole('button', { name: 'Remove Tidy the shed' }).click();
  await page.getByRole('alertdialog').getByText('Finish the task first').waitFor();

  // The same folder as in the dev server on Node, and one that breaks only in the window.
  cpSync(path.join(SITE, '.vibeness/features/greeting'), path.join(home, 'user-features/greeting'), { recursive: true });
  const bad = path.join(home, 'user-features/bad');
  mkdirSync(bad);
  writeFileSync(path.join(bad, 'feature.json'), JSON.stringify({ id: 'bad', name: 'Bad', description: 'Breaks while it draws', api: 1 }));
  writeFileSync(
    path.join(bad, 'ui.tsx'),
    `import { feature } from '@vibeness/sdk/window'; import { AboveComposer } from '@features/composer';
     export default feature((v) => v.add(AboveComposer, () => { throw new Error('cannot draw'); }));`,
  );
  await page.getByRole('button', { name: 'Features' }).click();
  for (const id of ['greeting', 'bad']) await page.locator(`[data-feature=${id}]`).getByRole('button', { name: 'Approve' }).click();
  await page.getByRole('button', { name: 'Greeting' }).click();
  await page.getByRole('button', { name: 'Greeted 0 times' }).click();
  await page.getByRole('button', { name: 'Greeted 1 times' }).waitFor();
  await shot(page, 'features');

  // Off and on again, without loading the window.
  await page.locator('[data-feature=tasks]').getByRole('switch').click();
  await page.getByRole('button', { name: 'Tasks', exact: true }).waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'idle Tidy the shed' }).click();
  await page.getByRole('alert').getByText('cannot draw').waitFor();
  expect(await page.getByLabel('Message', { exact: true }).isVisible()).toBe(true);
  await shot(page, 'broken');
  await page.getByRole('button', { name: 'Features' }).click();
  await page.getByRole('button', { name: 'Needs attention' }).click();
  await page.locator('[data-feature=bad]').getByText('cannot draw').waitFor();

  await page.keyboard.press('Meta+k');
  await page.getByLabel('Search', { exact: true }).fill('shed');
  await page.getByRole('button', { name: 'Tidy the shed Chat' }).waitFor();
  expect(await page.evaluate(() => (window as any).same)).toBe(true);
  expect(problems.filter((p) => !p.includes('cannot draw'))).toEqual([]);

  // A copy of the frame that breaks can be taken back without the frame.
  await page.getByRole('button', { name: 'Features' }).click();
  await page.locator('[data-feature=desktop]').getByRole('button', { name: 'Customize' }).click();
  await page.locator('[data-feature=desktop]').getByText('Your copy').waitFor();
  const frame = path.join(home, 'user-features/desktop/ui.tsx');
  writeFileSync(frame, readFileSync(frame, 'utf8').replace('v.add(Root, Window);', "throw new Error('no frame');"));
  await page.locator('[data-feature=desktop]').getByRole('button', { name: 'Use the change' }).click();
  await page.getByText('The window cannot be drawn').waitFor();
  await page.getByRole('button', { name: 'Back to the original' }).click();
  await page.getByRole('button', { name: 'New chat' }).waitFor();
  await page.close();
  await program.stop();
}, 40_000);

test('the panel on a page: chat, picked element, tools', async () => {
  const site = await startSite(one, path.join(folder, 'panel'));
  const { page, problems } = await open(site.url);
  const panel = page.frameLocator('iframe[title=Vibeness]');
  await panel.getByLabel('Message', { exact: true }).fill('Look at');
  await panel.getByRole('button', { name: 'Pick an element' }).click();
  await page.getByText('Two').click();
  await page.waitForFunction(() => (document.querySelector('iframe')!.contentDocument!.querySelector('textarea') as HTMLTextAreaElement).value.includes('nth-of-type(2)'));
  await panel.getByLabel('Message', { exact: true }).press('Enter');
  await panel.getByRole('log').getByText('(1)').waitFor();
  await shot(page, 'panel');
  await panel.getByRole('button', { name: /^Tools/ }).click();
  await panel.getByRole('button', { name: 'Greeted 0 times' }).click();
  await panel.getByRole('button', { name: 'Greeted 1 times' }).waitFor();
  await panel.getByLabel('Page').getByText('A page').waitFor();
  await shot(page, 'panel-tools');
  expect(problems).toEqual([]);
  site.stop();
}, 40_000);

test('an agent that begins anew says so in the window', async () => {
  const running = await startCore({ release: one, home: path.join(folder, 'anew') });
  const { id } = await running.say('hello');
  await running.stop();
  const again = await startCore({ release: one, home: path.join(folder, 'anew') });
  await again.say('more', id);
  const { page } = await open(`${again.url}/#owner`);
  await page.getByRole('button', { name: 'idle hello' }).click();
  await page.getByRole('log').getByText('does not know what was said before').waitFor();
  await page.close();
  await again.stop();
}, 20_000);

test('agent, model and mode are chosen beside the message', async () => {
  const home = path.join(folder, 'choices');
  const running = await startCore({ release: one, home, agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'] } });
  await running.say('hello');
  const { page, problems } = await open(`${running.url}/#owner`);
  const choose = async (from: string, to: string) => {
    await page.locator('.choices').getByRole('combobox').filter({ hasText: from }).click();
    await page.getByRole('option', { name: to, exact: true }).click();
  };
  const send = async (text: string) => {
    await page.getByLabel('Message', { exact: true }).fill(text);
    await page.keyboard.press('Enter');
  };
  // In a new chat, before the agent has said anything.
  await choose('SMALL', 'BIG');
  await send('settings');
  await page.getByRole('log').getByText('big low ask').waitFor();
  await choose('ASK', 'FREE');
  await page.locator('.choices').getByRole('combobox').filter({ hasText: 'FREE' }).waitFor();
  await send('settings');
  await page.getByRole('log').getByText('big low free').waitFor();
  await choose('BIG', 'BROKEN');
  await page.getByTitle('Not in your plan').getByRole('combobox').filter({ hasText: 'BIG' }).waitFor();
  await shot(page, 'choices');
  // The next chat begins with the choice for new chats, not with that of this chat.
  await page.getByRole('button', { name: 'New chat' }).click();
  await page.locator('.choices').getByRole('combobox').filter({ hasText: 'BIG' }).waitFor();
  await page.locator('.choices').getByRole('combobox').filter({ hasText: 'Custom' }).click();
  await shot(page, 'agents');
  expect(problems).toEqual([]);
  await page.close();
  await running.stop();
}, 20_000);

test('safe mode says so, and an agent that is silent at its start can be stopped', async () => {
  const home = path.join(folder, 'safe');
  writeFeature(path.join(home, 'user-features'), 'mine', { 'ui.tsx': 'export default () => {};' });
  const running = await startCore({ release: one, home, safe: true, agent: { command: 'sleep', args: ['60'] } });
  const { page, problems } = await open(`${running.url}/#owner`);
  await page.getByRole('status').getByText('Safe mode').waitFor();
  await page.getByRole('button', { name: 'Features' }).click();
  await page.locator('[data-feature=mine]').getByText('Not running in safe mode').waitFor();
  await page.getByRole('button', { name: 'Leave safe mode' }).waitFor();
  await shot(page, 'safe');
  await page.getByRole('button', { name: 'New chat' }).click();
  await page.getByLabel('Message', { exact: true }).fill('hello');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Stop' }).click();
  await page.getByRole('alert').getByText('Stopped').waitFor();
  await page.getByRole('button', { name: 'Stop' }).waitFor({ state: 'detached' });
  expect(problems).toEqual([]);
  await page.close();
  await running.stop();
}, 20_000);

test('a window without the key says so, and takes the key when it is added to the address', async () => {
  const program = new Program({ home: path.join(folder, 'key'), release: one, port: await freePort(), agent: AGENT });
  await program.start();
  const { page } = await open(`${program.url}/`);
  await page.getByText('The window was opened without its key').waitFor();
  // Only the part after # changes: the browser itself does not load the page again.
  await page.goto(`${program.url}/#${program.token}`);
  await page.getByLabel('Message', { exact: true }).waitFor();
  await page.goto(`${program.url}/#wrong`);
  await page.getByText('The window was opened without its key').waitFor();
  await page.close();
  await program.stop();
}, 20_000);

test('two profiles in the window, and another window beside it', async () => {
  const home = path.join(folder, 'profiles');
  const running = await startCore({ release: one, home, agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'] } });
  await running.say('hello from home');
  const { page, problems } = await open(`${running.url}/#owner`);
  const side = page.locator('.side');
  const pick = async (group: string, to: string) => {
    await page.getByRole('group', { name: group, exact: true }).getByRole('combobox').click();
    await page.getByRole('option', { name: to, exact: true }).click();
  };
  await side.getByRole('button', { name: 'Profiles' }).click();
  await page.getByLabel('New profile').fill('Work');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('region', { name: 'Work' }).waitFor();
  await shot(page, 'profiles');
  await pick('Profile', 'Work');
  await side.getByText('hello from home').waitFor({ state: 'detached' });

  // What is set at a feature is set for this profile.
  await side.getByRole('button', { name: 'Features' }).click();
  const claude = page.locator('[data-feature=claude]');
  await claude.getByRole('button', { name: 'Settings' }).click();
  await claude.getByText('In the profile Work').waitFor();
  expect(await claude.getByLabel('Folder').count()).toBe(0);
  await pick('Login', 'In a folder I choose');
  await claude.getByLabel('Folder').fill('/not/there');
  await claude.getByRole('button', { name: 'Save' }).click();
  await claude.getByText('There is no folder /not/there').waitFor();
  await claude.getByLabel('Folder').fill(home);
  await claude.getByRole('button', { name: 'Save' }).click();
  await claude.getByRole('alert').waitFor({ state: 'detached' });
  await shot(page, 'feature-settings');

  await side.getByRole('button', { name: 'New chat' }).click();
  await page.getByLabel('Message', { exact: true }).fill('env CLAUDE_CONFIG_DIR');
  await page.keyboard.press('Enter');
  await page.getByRole('log').getByText(home, { exact: true }).waitFor();

  // Each window has its own profile. A new one begins in the last.
  const { page: other } = await open(`${running.url}/#owner`);
  await other.locator('.side').getByText('hello from home').waitFor();
  await page.getByRole('log').getByText(home, { exact: true }).waitFor();
  await other.close();
  await page.reload();
  await side.getByText('env CLAUDE_CONFIG_DIR').waitFor();

  // The choice for new chats belongs to the profile.
  await side.getByRole('button', { name: 'New chat' }).click();
  const model = (name: string) => page.locator('.choices').getByRole('combobox').filter({ hasText: name });
  await model('SMALL').click();
  await page.getByRole('option', { name: 'BIG', exact: true }).click();
  await model('BIG').waitFor();
  await pick('Profile', 'Personal');
  await model('SMALL').waitFor();
  await pick('Profile', 'Work');
  await model('BIG').waitFor();
  // The folder that is not there.
  expect(problems).toEqual([expect.stringContaining('500')]);
  await page.close();
  await running.stop();
}, 30_000);

test('a window from an older release loads itself again and keeps what is being typed', async () => {
  const program = new Program({ home: path.join(folder, 'newer'), release: one, port: await freePort(), agent: AGENT });
  await program.start();
  const { page, problems } = await open(`${program.url}/#${program.token}`);
  await page.getByRole('button', { name: 'Features' }).click();
  await page.evaluate(() => void ((window as any).same = true));
  await page.getByRole('button', { name: 'New chat' }).click();
  await page.getByLabel('Message', { exact: true }).fill('a draft');
  // Its features may count on what only the new window has.
  const newer = path.join(folder, 'newer-release');
  cpSync(two, newer, { recursive: true });
  const html = path.join(newer, 'window/index.html');
  writeFileSync(html, readFileSync(html, 'utf8').replace(/data-window="\w+"/, 'data-window="another"'));
  expect(await program.use(newer)).toBe(true);
  await page.waitForFunction(() => !(window as any).same && document.documentElement.dataset.window === 'another');
  await page.waitForFunction(() => document.querySelector('textarea')?.value === 'a draft');
  // And only once.
  await page.evaluate(() => void ((window as any).same = true));
  await Bun.sleep(500);
  expect(await page.evaluate(() => (window as any).same)).toBe(true);
  expect(problems).toEqual([]);
  await page.close();
  await program.stop();
}, 20_000);
