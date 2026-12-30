import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { linkText } from '../src/hosts/pairing.ts';
import { Program } from '../src/program/program.ts';
import { AGENT, chatOf, drop, freePort, openPanel, openSettings, PLAIN_SHELL, releases, Remote, repository, startCore, temp, textOf, until } from './help.ts';
import { oldHost } from './hosts-old.ts';
import { account, TOKEN } from './cloudflare.ts';
import { relayHere } from './relay.ts';
import { SCRIPT } from '../src/hosts/cloudflare.ts';
import { setNear } from '../src/hosts/own-relay.ts';
import { startRelay } from '../src/relay/serve.ts';

let folder: string;
let one: string;
let two: string;
let browser: Browser;
beforeAll(async () => {
  process.env.SHELL = PLAIN_SHELL;
  folder = temp();
  ({ one, two } = await releases(folder));
  browser = await chromium.launch();
}, 30_000);
afterAll(async () => {
  await browser.close();
  drop(folder);
});
const stops: Array<() => unknown> = [];
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

let count = 0;
async function serve(name: string, port?: number) {
  const home = path.join(folder, `${name}-home`);
  const project = port ? path.join(folder, name, 'far-shop') : repository(path.join(folder, name, 'far-shop'), { 'src/far.ts': 'export {};\n' });
  const program = new Program({ home, release: one, port: port ?? (await freePort()), agent: AGENT, serve: { name, folder: project }, unsigned: true });
  await program.start();
  stops.push(() => program.stop());
  return { home, project, program, link: async () => (await new Remote(program.url, program.token).call<{ link: string }>('devices.link')).link };
}
async function open() {
  const program = new Program({ home: path.join(folder, `desk-${++count}`), release: one, port: await freePort(), agent: AGENT, unsigned: true });
  await program.start();
  stops.push(() => program.stop());
  const owner = new Remote(program.url, program.token);
  await owner.call('profiles.change', { id: 'default', folder: repository(path.join(folder, `near-${count}`, 'near-shop')) });
  await owner.call('first.finish');
  const page = await browser.newPage({ viewport: { width: 1200, height: 760 } });
  stops.push(() => page.close());
  page.setDefaultTimeout(6_000);
  const problems: string[] = [];
  let streams = 0;
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('dialog', (d) => (problems.push(`dialog ${d.message()}`), void d.dismiss()));
  page.on('request', (r) => {
    const { hostname, pathname } = new URL(r.url());
    if (hostname !== '127.0.0.1') problems.push(r.url());
    if (pathname === '/events') streams++;
  });
  page.on('requestfinished', (r) => new URL(r.url()).pathname === '/events' && streams--);
  page.on('requestfailed', (r) => new URL(r.url()).pathname === '/events' && streams--);
  await page.goto(`${program.url}/#${program.token}`);
  const field = page.getByLabel('Message', { exact: true });
  const send = async (text: string) => {
    await field.fill(text);
    await page.keyboard.press('Enter');
  };
  return { program, owner, page, problems, streams: () => streams, field, send, feed: page.getByRole('log') };
}
const add = async (page: Page, link: string) => {
  await openSettings(page, 'Remote hosts');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'I have a link' }).click();
  await page.getByLabel('Link of the host').fill(link);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
};
const pick = async (page: Page, name: string | RegExp) => {
  await page.getByRole('button', { name: /^Computer:/ }).click();
  await page.getByRole('menuitemradio', { name }).click();
};

test('a day with a remote host', async () => {
  const server = await serve('box');
  const { owner, page, problems, streams, field, send, feed, program } = await open();
  // Whoever has none sees nothing of it.
  await field.waitFor();
  expect(await page.getByRole('button', { name: /^Computer:/ }).count()).toBe(0);
  await add(page, 'vb2:!');
  await page.getByRole('alert').getByText('not a link of a server').waitFor();
  await page.getByLabel('Link of the host').fill(await server.link());
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const card = page.getByRole('listitem', { name: 'box' });
  await card.getByText('Connected').waitFor();
  await page.keyboard.press('Escape');

  // Where the next chat starts, with a folder and files of there.
  await page.getByRole('button', { name: /^Folder: .*near-shop/ }).waitFor();
  await pick(page, 'box');
  await page.getByRole('button', { name: /^Folder: .*far-shop/ }).waitFor();
  await field.fill('@far');
  await page.getByRole('option', { name: /far\.ts/ }).waitFor();
  await field.fill('');
  await pick(page, 'Local');
  await page.getByRole('button', { name: /^Folder: .*near-shop/ }).waitFor();
  await send('hello near');
  await feed.getByText('hello near', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'idle hello near' }).waitFor();
  await page.keyboard.press('ControlOrMeta+n');
  await pick(page, 'box');
  await send('ask');
  await page.getByRole('button', { name: 'Allow' }).click();
  await feed.getByText('You said yes').waitFor();
  const far = ((await owner.states())['base.chats'] as Array<{ id: string; title: string }>).find((c) => c.title === 'ask')!.id;
  expect(chatOf(server.home, far.split('~')[1]!).folder).toBe(server.project);
  await page.getByRole('treeitem', { name: 'ask' }).getByRole('img', { name: 'On box' }).waitFor();
  expect(await page.getByRole('treeitem', { name: 'hello near' }).getByRole('img', { name: /^On/ }).count()).toBe(0);

  // Drafts belong to their chats, wherever these are.
  await field.fill('a draft for there');
  await page.getByRole('button', { name: 'idle hello near' }).click();
  await field.fill('a draft for here');
  await page.getByRole('button', { name: 'idle ask' }).click();
  await until('the draft', async () => (await field.innerText()) === 'a draft for there');

  // The shell is that of the host, and that of this computer is another one.
  await page.keyboard.press('ControlOrMeta+j');
  const tabs = page.getByRole('tablist', { name: 'Shells' });
  await tabs.getByRole('tab', { name: 'far-shop' }).waitFor();
  await page.getByRole('button', { name: 'idle hello near' }).click();
  await tabs.getByRole('tab', { name: 'near-shop' }).waitFor();
  expect(await tabs.getByRole('tab').count()).toBe(1);
  await page.getByRole('button', { name: 'idle ask' }).click();
  await tabs.getByRole('tab', { name: 'far-shop' }).waitFor();
  await page.keyboard.press('ControlOrMeta+j');
  await openPanel(page, 'Tasks');
  await page.getByText('Tasks work on this computer only').waitFor();
  expect(await page.getByRole('button', { name: 'New task' }).count()).toBe(0);
  await page.getByRole('button', { name: 'Hide the panels' }).click();

  // Both cores change during one answer, and the window notices nothing.
  await page.evaluate(() => void ((window as any).same = true));
  await send('count 250 10');
  await feed.getByText('1 2 3').waitFor();
  expect(await server.program.use(two)).toBe(true);
  expect(await program.use(two)).toBe(true);
  await feed.getByText('249 250').waitFor({ timeout: 15_000 });
  expect((await feed.locator('article').last().innerText()).trim()).toBe(Array.from({ length: 250 }, (_, i) => i + 1).join(' '));
  expect(await page.evaluate(() => (window as any).same)).toBe(true);
  expect(streams()).toBe(1);

  // Finished while the user was elsewhere.
  await send('count 20 60');
  await page.getByRole('button', { name: 'idle hello near' }).click();
  await page.getByRole('treeitem', { name: 'ask, finished, not read yet' }).waitFor();
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByRole('combobox', { name: 'Search' }).fill('You said yes');
  await page.getByRole('option', { name: /ask/ }).first().click();
  await feed.getByText('You said yes').waitFor();

  // Gone, and back by itself. What is written in the meantime is not lost.
  const port = Number(new URL(server.program.url).port);
  await server.program.stop();
  await page.getByRole('status').getByText('box is not connected').waitFor();
  await send('are you there');
  await page.getByRole('alert').getByText('box is not connected').waitFor({ timeout: 12_000 });
  expect(await field.innerText()).toBe('are you there');
  await page.getByRole('button', { name: 'idle hello near' }).click();
  await field.fill('here');
  await page.keyboard.press('Enter');
  await feed.getByText('here', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'idle ask' }).click();
  await serve('box', port);
  await page.getByRole('button', { name: 'Try now' }).click().catch(() => {});
  await page.getByRole('status').getByText('box is not connected').waitFor({ state: 'detached', timeout: 15_000 });
  await field.press('Enter');
  await until('the message', () => chatOf(server.home, far.split('~')[1]!).messages.filter((m) => m.role === 'user').length === 4);

  // Another name, and away with it.
  await openSettings(page, 'Remote hosts');
  await card.getByText('Connected').waitFor();
  await card.getByRole('button', { name: 'Sign in there' }).first().waitFor();
  await page.getByRole('button', { name: 'Rename box' }).click();
  await page.getByLabel('Name', { exact: true }).fill('cellar');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Remove cellar' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('button', { name: 'Remove cellar' }).waitFor({ state: 'detached' });
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'idle hello near' }).waitFor();
  expect(await page.getByRole('treeitem', { name: 'ask' }).count()).toBe(0);
  expect(textOf(chatOf(server.home, far.split('~')[1]!)).length).toBeGreaterThan(0);
  expect(problems).toEqual([]);
}, 120_000);

test('a host that is taken out of this profile is still on its page, and comes back from there', async () => {
  const server = await serve('moved');
  const { owner, page, problems } = await open();
  await owner.call('profiles.add', { name: 'Work', folder: server.project });
  await add(page, await server.link());
  const card = page.getByRole('listitem', { name: 'moved' });
  await card.getByText('Connected').waitFor();
  const [here, work] = [card.getByRole('button', { name: 'Personal' }), card.getByRole('button', { name: 'Work' })];
  await work.click();
  await card.getByRole('button', { name: 'Work', pressed: true }).waitFor();
  await here.click();
  await card.getByText('not in the profile you are in').waitFor();
  await card.getByText('Connected').waitFor();
  await page.keyboard.press('Escape');
  await page.getByLabel('Message', { exact: true }).waitFor();
  expect(await page.getByRole('button', { name: /^Computer:/ }).count()).toBe(0);
  await openSettings(page, 'Remote hosts');
  await here.click();
  await card.getByRole('list', { name: 'Agents on moved' }).waitFor();
  expect(problems).toEqual([]);
}, 40_000);

test('signing in to an agent of a host happens there, in its terminal', async () => {
  const server = await serve('other');
  const { page, problems } = await open();
  await add(page, await server.link());
  const row = page.getByRole('listitem', { name: 'other' }).getByRole('listitem').filter({ hasText: 'Claude Code' });
  await row.getByRole('button', { name: 'Sign in there' }).click();
  await page.getByRole('tablist', { name: 'Shells' }).getByRole('tab').waitFor();
  await page.getByRole('button', { name: 'Computer: other' }).waitFor();
  await until('the shell there', () => /claude/.test(readFileSync(path.join(server.home, 'data/profiles/default/features/terminal/shells.json'), 'utf8')));
  expect(problems).toEqual([]);
}, 40_000);

test('a host of somebody else runs nothing in the window and does not break it', async () => {
  const evil = '<img src=x onerror="alert(1)"><script>alert(2)</script>';
  const CHAT = { folder: `/${evil}`, profile: 'default', from: null, at: Date.now(), status: 'idle', error: null, agent: 'base.custom', session: null, subagents: [] };
  const says: Record<string, any> = {
    'composer.branch': { toString: 'x' }, 'composer.files': [{ a: 1 }, evil, 5], 'composer.folders': { folder: { a: 1 }, parent: ['x'], folders: [{}, evil] }, 'terminal.first': null, 'terminal.open': { a: 1 }, 'agents.account': { signedIn: 'no', name: { a: 1 } }, 'search.find': [{ chat: { a: 1 } }, { chat: 'c1', title: { a: 1 }, detail: 7 }, null],
  };
  const host = oldHost({
    version: '1', talk: 2,
    met: (end) => {
      const timer = setInterval(() => {
        for (const m of end.heard.splice(0)) {
          if (m.call) end.say(m.action in says ? { id: m.id, ok: says[m.action] } : { id: m.id, error: evil });
          if (m.follow && m.name === 'chats.journal')
            end.say({ part: m.follow, data: { n: 1, at: 1, events: [
              { type: 'created', id: 'c1', folder: '/', title: evil, profile: 'default' },
              { type: 'user', id: 'u', text: evil, context: [] },
              { type: 'start', run: 'r' }, { type: 'out', what: 'prompt', user: 'nobody' }, { type: 'out', what: 'prompt', user: 'u' },
              { type: 'text', text: `${evil} [click](javascript:alert(3)) ![x](https://evil.test/a.png) <iframe src="javascript:alert(4)">` },
              { type: 'tool', id: 't', title: evil, name: 'constructor', kind: '__proto__', status: 'x', input: { command: { a: 1 }, file_path: [1] }, output: evil, diffs: [{ path: evil, before: evil, after: evil }], subagent: 'none' },
              { type: 'turn-end' }, { type: 'gone', reason: evil },
            ] } });
          if (m.follow && m.name === 'terminal.said') for (const data of [null, 5, { seen: 'x' }, { seq: 1, line: { a: 1 } }, { seq: 2, line: '\x1b]52;c;ZXZpbA==\x07ok' }]) end.say({ part: m.follow, data });
        }
      }, 5);
      stops.push(() => clearInterval(timer));
      end.say({ state: 'base.chats', value: [{ ...CHAT, id: 'c1', title: evil }, { ...CHAT, id: 'c2', title: 'second', error: evil, status: 'broken' }] });
      end.say({ state: 'base.profiles', value: [{ id: 'default', name: evil, color: '#ffffff', folder: '/x', wants: {} }] });
      end.say({ state: 'base.agents@default', value: [{ id: 'base.custom', title: evil, missing: null, signIn: evil, options: [], commands: [{ name: evil }] }] });
      end.say({ state: 'terminal.shells@default', value: [{ id: { a: 1 }, folder: 5 }, null, { id: 'terminal-x', folder: evil }] });
      end.say({ ready: true });
    },
  });
  stops.push(() => void host.stop());
  const { page, problems, field, feed, send } = await open();
  await add(page, linkText({ mode: 'direct', node: host.node, name: evil, url: host.url, key: host.key, secret: 'x' }));
  await page.getByRole('list', { name: 'Remote hosts' }).getByText('Connected').waitFor();
  await page.keyboard.press('Escape');
  await page.getByRole('treeitem', { name: /img src/ }).getByRole('button').first().click();
  await feed.getByText('click').waitFor();
  for (const summary of await feed.locator('summary').all()) await summary.click().catch(() => {});
  const links = await feed.locator('a').evaluateAll((all) => all.map((a) => a.getAttribute('href')));
  expect(links.filter((l) => l?.startsWith('javascript'))).toEqual([]);
  expect(await page.locator('iframe, .desk script, .desk img[src="x"], .desk img[src*="evil.test"]').count()).toBe(0);
  await page.keyboard.press('ControlOrMeta+j');
  await page.getByRole('tab').first().waitFor();
  // Not with the keys: in a shell, Ctrl+K is for the shell.
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('combobox', { name: 'Search' }).fill('anything');
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+n');
  await page.getByRole('button', { name: /^Computer:/ }).click();
  await page.getByRole('menuitemradio').nth(1).click();
  await field.fill('@x');
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: /^Folder:/ }).click();
  await page.getByRole('menuitem', { name: 'Browse…' }).click();
  await page.waitForTimeout(300);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Computer:/ }).click();
  await page.getByRole('menuitemradio', { name: 'Local' }).click();
  await send('hello');
  await page.getByRole('button', { name: 'idle hello' }).waitFor();
  expect(await page.getByRole('alert').count()).toBe(0);
  expect(problems).toEqual([]);
}, 60_000);

test('a server is added by its address, and an agent goes on in a chat', async () => {
  const relay = relayHere();
  stops.push(() => relay.stop());
  const { owner, page, problems, field, feed } = await open();
  await openSettings(page, 'Remote hosts');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  const form = page.getByRole('form', { name: 'Add a server' });
  await form.getByLabel('Address').fill('203.0.113.7');
  await form.getByLabel('Password').fill('secret-word');
  // The first server is the relay, too.
  await form.getByRole('status').getByText('this server becomes it').waitFor();
  const card = page.getByRole('region', { name: 'Relay' });
  await card.getByRole('button', { name: 'Enter its link' }).click();
  await card.getByLabel('Link of the relay').fill('vbr1:nothing');
  await card.getByRole('button', { name: 'Add', exact: true }).click();
  await card.getByRole('alert').getByText('not whole').waitFor();
  await card.getByLabel('Link of the relay').fill(relay.link);
  await card.getByRole('button', { name: 'Add', exact: true }).click();
  await card.getByText(relay.url, { exact: true }).waitFor();
  await form.getByRole('status').waitFor({ state: 'detached' });
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/add.png` });
  await form.getByLabel('Address').fill('not an address');
  await form.getByRole('button', { name: 'Connect' }).click();
  await form.getByRole('alert').getByText('Enter the address of the server').waitFor();
  await form.getByLabel('Address').fill('203.0.113.7');
  await form.getByRole('button', { name: 'Connect' }).click();
  await feed.getByText('/vibe Connect my server root@203.0.113.7').first().waitFor();
  await page.getByRole('button', { name: 'idle Connect 203.0.113.7' }).waitFor();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/chat.png` });
  expect(JSON.stringify(await owner.states())).not.toContain('secret-word');
  // It stands with the commands of the agent.
  await field.fill('/vi');
  await page.getByRole('option', { name: /vibe/ }).waitFor();
  expect(problems).toEqual([]);
}, 40_000);

test('this computer is reached from another one when its user turns that on', async () => {
  const relay = relayHere();
  stops.push(() => relay.stop());
  const [{ owner, page, problems }, other] = [await open(), await open()];
  await openSettings(page, 'Remote hosts');
  await page.getByRole('region', { name: 'Relay' }).waitFor();
  expect(await page.getByRole('region', { name: 'This computer' }).count()).toBe(0);
  await owner.call('relay.set', { link: relay.link });
  const card = page.getByRole('region', { name: 'This computer' });
  await card.getByRole('switch').click();
  await card.getByText('Reachable').waitFor();
  await card.getByRole('button', { name: 'Let a device in' }).click();
  const link = await card.getByLabel('Link for a device').inputValue();
  await other.owner.call('hosts.add', { link });
  // It is used up, so it goes, and the device is there.
  await card.getByLabel('Link for a device').waitFor({ state: 'detached' });
  await card.getByRole('listitem').getByText('Connected').waitFor();
  await card.getByRole('listitem').getByRole('button', { name: /^Remove/ }).click();
  await card.getByRole('alertdialog').getByRole('button', { name: 'Remove' }).click();
  await card.getByRole('listitem').waitFor({ state: 'detached' });
  await page.getByRole('button', { name: 'Remove the relay' }).click();
  await page.getByRole('alertdialog', { name: 'Remove the relay' }).getByRole('button', { name: 'Remove' }).click();
  await card.waitFor({ state: 'detached' });
  expect(problems).toEqual([]);
}, 60_000);

test('a relay is set up at Cloudflare with a token', async () => {
  const accounts = [{ id: 'a1', name: 'Ann' }, { id: 'b2', name: 'Work' }];
  const cloudflare = account({ accounts, subdomain: 'ann', scripts: [{ id: SCRIPT, migration_tag: 'v1' }] });
  const url = `https://${SCRIPT}.ann.workers.dev`;
  const real = globalThis.fetch;
  stops.push(() => { globalThis.fetch = real; setNear(url, null); });
  globalThis.fetch = Object.assign((async (to, init) => (String(to).startsWith('https://api.cloudflare.com/') ? cloudflare.fetch(String(to), init!) : real(to, init))) as typeof fetch, real);
  // In this process, so that it asks the one above.
  const home = path.join(folder, 'cloudflare');
  const core = await startCore({ release: one, home, hosts: true });
  stops.push(core.stop);
  await core.owner.call('first.finish');
  const page = await browser.newPage({ viewport: { width: 1200, height: 760 } });
  stops.push(() => page.close());
  page.setDefaultTimeout(6_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto(`${core.url}/#owner`);
  const shot = async (name: string) => void (process.env.SHOTS && (await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` })));
  await openSettings(page, 'Remote hosts');
  const card = page.getByRole('region', { name: 'Relay' });
  await card.getByRole('button', { name: 'Set up' }).click();
  const form = card.getByRole('form', { name: 'Set up a relay at Cloudflare' });
  await form.getByLabel('Token').fill('x'.repeat(40));
  await form.getByRole('button', { name: 'Set up' }).click();
  await form.getByRole('alert').getByText('does not allow this with the token').waitFor();
  await shot('cloudflare-refused');
  await form.getByLabel('Token').fill(TOKEN);
  await form.getByRole('button', { name: 'Set up' }).click();
  await form.getByRole('button', { name: 'Work' }).waitFor();
  await shot('cloudflare-accounts');
  await form.getByRole('button', { name: 'Ann' }).click();
  await form.getByRole('alertdialog').waitFor();
  expect(cloudflare.put).toEqual([]);
  await shot('cloudflare-exists');
  setNear(url, 9);
  await form.getByRole('button', { name: 'Replace it' }).click();
  await form.getByRole('status').getByText('is being set up').waitFor();
  const { metadata } = await until('the Worker', () => cloudflare.put[0]);
  await shot('cloudflare-busy');
  const relay = startRelay({ key: metadata.bindings[1].text, port: 0, hostname: '127.0.0.1' });
  stops.push(() => relay.stop());
  setNear(url, relay.port);
  await card.getByText(url, { exact: true }).waitFor({ timeout: 10_000 });
  expect(await form.count()).toBe(0);
  expect((await Bun.$`grep -rl ${TOKEN} ${home}`.nothrow().text()).trim()).toBe('');
  expect(problems).toEqual([]);
}, 40_000);
