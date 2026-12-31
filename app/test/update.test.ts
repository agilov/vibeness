import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash, generateKeyPairSync } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { statusOf } from '../src/base/chat.ts';
import type { Application } from '../src/program/application.ts';
import { PROTOCOL } from '../src/program/messages.ts';
import { Program } from '../src/program/program.ts';
import { pack, publicOf, seal, type Manifest } from '../src/program/releases.ts';
import type { Now } from '../features/update/state.ts';
import { AGENT, chatOf, drop, freePort, openSettings, Remote, temp, textOf, until } from './help.ts';

const newKey = () => generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
const KEY = newKey();
const SHOTS = process.env.SHOTS;

let folder: string;
let built: string;
let browser: Browser;
beforeAll(async () => {
  folder = temp();
  built = await buildRelease(path.join(folder, 'built'), '1.0.0');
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

/** Where releases are fetched from. */
async function updates() {
  const files = new Map<string, Buffer>();
  const asked: http.IncomingMessage[] = [];
  let slow = 0;
  const server = http.createServer(async (req, res) => {
    asked.push(req);
    const file = files.get(decodeURIComponent(req.url!.slice('/next/'.length)));
    if (!file) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-length': file.length });
    if (!slow) return void res.end(file);
    for (let at = 0; at < file.length; at += Math.ceil(file.length / 10)) {
      res.write(file.subarray(at, at + Math.ceil(file.length / 10)));
      await Bun.sleep(slow);
    }
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  stops.push(() => (server.closeAllConnections(), server.close()));
  const offer = (version: string, { key = KEY, broken = false, ...more }: { key?: string; broken?: boolean; notes?: string; link?: string; protocol?: number; application?: Manifest['application'] } = {}) => {
    const at = path.join(folder, `${version}-${files.size}-${asked.length}`);
    cpSync(built, at, { recursive: true });
    writeFileSync(path.join(at, 'release.json'), JSON.stringify({ version, protocol: more.protocol ?? PROTOCOL }));
    if (broken) writeFileSync(path.join(at, 'core', 'main.js'), 'process.on("message", () => process.exit(1)); process.send({ type: "prepared" });');
    files.set('latest.json', Buffer.from(seal(at, key, more)));
    files.set(`vibeness-${version}.release`, pack(at));
  };
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/next`, asked, offer, files, slowly: (ms: number) => void (slow = ms) };
}

async function begin({ home = temp(), release = built, ...more }: { home?: string; release?: string; application?: Application; restart?(): void } = {}) {
  const program = new Program({ home, release, port: await freePort(), agent: AGENT, key: publicOf(KEY), ...more });
  await program.start();
  stops.push(async () => (await program.stop(), drop(home)));
  const owner = new Remote(program.url, program.token);
  const now = async () => (await owner.states())['update.now'] as Now;
  const setting = (name: string, value: unknown) => owner.call('settings.set', { feature: 'update', name, value });
  return { home, program, owner, now, setting };
}

async function open(program: Program): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.setDefaultTimeout(6_000);
  stops.push(() => page.close());
  await page.goto(`${program.url}/#${program.token}`);
  await openSettings(page, 'Updates');
  return page;
}
const shot = (page: Page, name: string) => SHOTS && page.screenshot({ path: path.join(SHOTS, `update-${name}.png`) });

test('without a server nobody is asked, and the page says so', async () => {
  const { program } = await begin();
  const page = await open(program);
  await page.getByText('Version 1.0.0').waitFor();
  await page.getByText('No update server is set').waitFor();
  expect(await page.getByRole('button', { name: 'Check' }).isDisabled()).toBe(true);
  await shot(page, 'none');
});

test('from the check to the new version, while an agent answers, and back', async () => {
  const server = await updates();
  const { program, owner, home, setting } = await begin();
  await setting('auto', false);
  const page = await open(program);
  await page.getByLabel('Update server').fill(server.url);
  await page.getByRole('button', { name: 'Save' }).click();
  server.offer('1.0.0');
  await page.getByRole('button', { name: 'Check' }).click();
  await page.getByText('The newest there is').waitFor();

  server.offer('1.1.0', { notes: '## Faster\n\n- Chats open **at once**\n- <img src="https://elsewhere.example/x.png">' });
  await page.getByRole('button', { name: 'Check' }).click();
  const offer = page.getByRole('region', { name: 'Version 1.1.0' });
  await offer.getByRole('heading', { name: 'Faster' }).waitFor();
  expect(await offer.locator('img').count()).toBe(0);
  await shot(page, 'offer');

  server.slowly(60);
  const chat = await owner.call<string>('chats.create', { folder: home, title: 'Busy' });
  await owner.call('chats.send', { chat, text: 'count 300 20' });
  await until('some of the answer', () => textOf(chatOf(home, chat)).length > 40);
  await offer.getByRole('button', { name: 'Update' }).click();
  await offer.getByRole('progressbar').waitFor();
  await until('some of it', async () => Number(await offer.getByRole('progressbar').getAttribute('aria-valuenow')) >= 30);
  await shot(page, 'loading');
  // One click does the rest as well.
  await page.getByRole('heading', { name: 'Version 1.1.0', exact: true }).waitFor();
  expect(statusOf(chatOf(home, chat))).toBe('working');
  // Nothing but the file is asked for, and nothing said about the user, the computer or the version.
  for (const { url, method, headers } of server.asked) {
    expect(`${method} ${url}`).toMatch(/^GET \/next\/(latest\.json|vibeness-1\.1\.0\.release)$/);
    const { host: _, ...said } = headers;
    expect(Object.keys(said).filter((name) => !['accept', 'accept-encoding', 'connection', 'user-agent', 'cache-control', 'pragma'].includes(name))).toEqual([]);
    expect(said['user-agent']).toBe('Vibeness');
  }

  await until('the answer', () => statusOf(chatOf(home, chat)) === 'idle');
  expect(textOf(chatOf(home, chat))).toBe(Array.from({ length: 300 }, (_, i) => `${i + 1} `).join(''));
  await page.getByText('What is new in it').click();
  await page.getByRole('heading', { name: 'Faster' }).waitFor();
  await shot(page, 'after');

  await page.getByRole('button', { name: 'Go back to 1.0.0' }).click();
  await page.getByRole('heading', { name: 'Version 1.0.0', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Use it now' }).waitFor();
  // The user has gone back from it, so nobody is reminded of it.
  await page.keyboard.press('Escape');
  await page.getByLabel('Message', { exact: true }).waitFor();
  expect(await page.getByRole('button', { name: 'Version 1.1.0 is there' }).count()).toBe(0);
}, 40_000);

test('what goes wrong is said, and nothing has changed', async () => {
  const server = await updates();
  const { program, setting } = await begin();
  await setting('auto', false);
  await setting('server', `${server.url}/`);
  const page = await open(program);
  const check = () => page.getByRole('button', { name: 'Check' }).click();
  const says = (text: string) => page.getByRole('alert').filter({ hasText: text }).waitFor();
  await check();
  await says('answers with 404');
  server.offer('1.1.0', { key: newKey() });
  await check();
  await says('not signed by Vibeness');
  // The first line is right, the file is another one.
  server.offer('1.1.0');
  server.files.set('vibeness-1.1.0.release', Buffer.concat([server.files.get('latest.json')!, Buffer.from('\nx')]));
  await check();
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await says('damaged');
  server.offer('1.2.0', { broken: true });
  await check();
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await says('It did not start here');
  await page.getByRole('button', { name: 'Try again' }).waitFor();
  await shot(page, 'failed');
  expect(program.releases.current.version).toBe('1.0.0');
  await setting('server', 'http://updates.example');
  await check();
  await says('has to begin with https://');
  await setting('server', `http://127.0.0.1:${await freePort()}`);
  await check();
  await says('cannot be reached');
}, 40_000);

test('one that needs a newer application leads there', async () => {
  const server = await updates();
  const { program, setting, owner, now } = await begin();
  await setting('auto', false);
  await setting('server', server.url);
  server.offer('2.0.0', { protocol: PROTOCOL + 1, link: 'https://example.com/vibeness' });
  const page = await open(program);
  await page.getByRole('button', { name: 'Check' }).click();
  await page.getByText('It needs a newer application').waitFor();
  expect(await page.getByRole('link', { name: 'Get the new application' }).getAttribute('href')).toBe('https://example.com/vibeness');
  expect(await page.getByRole('button', { name: 'Update', exact: true }).count()).toBe(0);
  await shot(page, 'unfit');
  await owner.call('update.update');
  await until('the refusal', async () => (await now()).error === 'There is nothing to download');
  server.offer('2.1.0', { protocol: PROTOCOL + 1, link: 'javascript:alert(1)' });
  await page.getByRole('button', { name: 'Check' }).click();
  await page.getByRole('region', { name: 'Version 2.1.0' }).waitFor();
  expect(await page.getByRole('link', { name: 'Get the new application' }).count()).toBe(0);
});

/** Applications as far as the program looks at them: which one it is, and that nobody has changed it. */
function applicationOf(id: string, { starts = true } = {}): { folder: string; about(system?: string): { application: NonNullable<Manifest['application']>; name: string; bytes: Buffer } } {
  const at = path.join(temp(), 'a');
  stops.push(() => drop(path.dirname(at)));
  const app = path.join(at, 'Vibeness.app');
  const file = path.join(app, 'Contents/MacOS/vibeness');
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, starts ? `#!/bin/sh\necho ${id}\n` : '#!/bin/sh\necho Too old >&2\nexit 1\n');
  chmodSync(file, 0o755);
  writeFileSync(path.join(app, 'Contents/Info.plist'), '<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleExecutable</key><string>vibeness</string><key>CFBundleIdentifier</key><string>test.vibeness</string></dict></plist>');
  Bun.spawnSync(['codesign', '-s', '-', app]);
  return {
    folder: app,
    about: (system) => {
      const name = `Vibeness-${id}.tar.gz`;
      Bun.spawnSync(['tar', '--no-mac-metadata', '-czf', `${at}/../${name}`, '-C', at, 'Vibeness.app']);
      const bytes = readFileSync(`${at}/../${name}`);
      return { name, bytes, application: { id, system, files: { [`${process.platform}-${process.arch}`]: { file: name, size: bytes.length, hash: createHash('sha256').update(bytes).digest('hex') } } } };
    },
  };
}
const saysOf = (folder: string) => Bun.spawnSync([path.join(folder, 'Contents/MacOS/vibeness')]).stdout.toString().trim();
const onMac = test.if(process.platform === 'darwin');

/** A release that lies in its application, as it does there. */
function inside(app: string): string {
  const release = path.join(app, '..', 'release-of-it');
  cpSync(built, release, { recursive: true });
  seal(release, KEY);
  return release;
}

onMac('one that needs another application brings it, and waits for agents only', async () => {
  const server = await updates();
  const old = applicationOf('old');
  const next = applicationOf('next').about('11.0');
  let restarts = 0;
  const application = { id: 'old', folder: old.folder };
  const release = inside(old.folder);
  const { program, setting, home, owner } = await begin({ release, application, restart: () => void restarts++ });
  await setting('auto', false);
  await setting('server', server.url);
  server.offer('2.0.0', { protocol: PROTOCOL + 1, link: 'https://example.com', application: next.application });
  server.files.set(next.name, next.bytes);
  const page = await open(program);
  await page.getByRole('button', { name: 'Check' }).click();
  await page.getByText('Vibeness starts again for it').waitFor();
  await shot(page, 'application');

  const chat = await owner.call<string>('chats.create', { folder: home, title: 'Busy' });
  await owner.call('chats.send', { chat, text: 'count 2000 20' });
  await until('some of the answer', () => textOf(chatOf(home, chat)).length > 40);
  await page.getByRole('button', { name: 'Update', exact: true }).click();
  await page.getByText('agents and terminals that are at work stop').waitFor();
  await shot(page, 'application-ready');
  expect(restarts).toBe(0);
  expect(server.asked.map(({ url }) => url)).not.toContain('/next/vibeness-2.0.0.release');
  await page.getByRole('button', { name: 'Restart now' }).click();
  await until('the end', () => restarts === 1);
  await page.getByText('closes now and opens again').waitFor();
  expect(saysOf(old.folder)).toBe('old');
  await program.stop();
  expect(saysOf(old.folder)).toBe('next');

  // The new application has a newer release in it. The one before is still there to go back to, although it went with its application.
  const newer = path.join(folder, 'newer');
  cpSync(built, newer, { recursive: true });
  writeFileSync(path.join(newer, 'release.json'), JSON.stringify({ version: '2.0.0', protocol: PROTOCOL }));
  drop(release);
  const after = await begin({ home, release: newer, application: { ...application, id: 'next' }, restart: () => {} });
  expect(after.program.releases).toMatchObject({ current: { version: '2.0.0' }, previous: { version: '1.0.0' } });
  expect(existsSync(path.join(home, 'application'))).toBe(false);
  await after.owner.call('update.use', { version: '1.0.0' });
  await until('the one before', () => after.program.releases.current.version === '1.0.0');
}, 40_000);

onMac('one that works in the application that is here takes over at once, and the new application follows when Vibeness ends', async () => {
  const server = await updates();
  const old = applicationOf('old');
  const next = applicationOf('next').about();
  const release = inside(old.folder);
  const { program, setting, owner, home } = await begin({ release, application: { id: 'old', folder: old.folder }, restart: () => {} });
  await setting('auto', false);
  await setting('server', server.url);
  server.offer('1.1.0', { application: next.application });
  server.files.set(next.name, next.bytes);
  await owner.call('update.update');
  await until('the new version', () => program.releases.current.version === '1.1.0');
  expect(saysOf(old.folder)).toBe('old');
  await program.stop();
  expect(saysOf(old.folder)).toBe('next');
  // The release in the new application is the one that runs already.
  drop(release);
  const newer = path.join(folder, 'in-the-new-one');
  cpSync(built, newer, { recursive: true });
  writeFileSync(path.join(newer, 'release.json'), JSON.stringify({ version: '1.1.0', protocol: PROTOCOL }));
  const after = await begin({ home, release: newer, application: { id: 'next', folder: old.folder }, restart: () => {} });
  expect(after.program.releases).toMatchObject({ current: { version: '1.1.0' }, previous: { version: '1.0.0' } });
}, 40_000);

onMac('without its application, a version that works here is taken all the same', async () => {
  const server = await updates();
  const old = applicationOf('old');
  const next = applicationOf('next').about();
  const { program, setting, owner, now } = await begin({ release: inside(old.folder), application: { id: 'old', folder: old.folder }, restart: () => {} });
  await setting('auto', false);
  await setting('server', server.url);
  server.offer('1.1.0', { application: next.application });
  server.files.set(next.name, next.bytes);
  await owner.call('update.update');
  await until('the new version', () => program.releases.current.version === '1.1.0');
  // One that works everywhere is taken without its application, if that cannot be had.
  server.offer('1.2.0', { application: { ...next.application, id: 'another' } });
  server.files.delete(next.name);
  await until('the page', async () => (await now().catch(() => null))?.releases?.current.version === '1.1.0');
  await owner.call('update.update');
  await until('the newest', () => program.releases.current.version === '1.2.0');
  // What waits belongs to a version that is not the one in use.
  await program.stop();
  expect(saysOf(old.folder)).toBe('old');
}, 40_000);

onMac('an application that is not what was signed, or does not run here, never gets the place', async () => {
  const server = await updates();
  const old = applicationOf('old');
  const restarts: number[] = [];
  const { program, setting, home, owner, now } = await begin({ release: inside(old.folder), application: { id: 'old', folder: old.folder }, restart: () => void restarts.push(1) });
  await setting('auto', false);
  await setting('server', server.url);
  const fails = async (version: string, { name, bytes, application }: ReturnType<ReturnType<typeof applicationOf>['about']>, why: string) => {
    server.offer(version, { protocol: PROTOCOL + 1, application });
    server.files.set(name, bytes);
    await owner.call('update.update');
    await until(why, async () => (await now()).error?.includes(why));
  };
  const good = applicationOf('good').about();
  const changed = Buffer.from(good.bytes);
  changed[changed.length - 9]! ^= 1;
  await fails('2.0.0', { ...good, bytes: changed }, 'is damaged');
  await fails('2.1.0', applicationOf('later').about('99.0'), 'needs macOS 99.0 or later');
  await fails('2.2.0', applicationOf('never', { starts: false }).about(), 'does not start on this computer: Too old');
  expect(existsSync(path.join(home, 'application/next'))).toBe(false);
  expect(restarts).toHaveLength(0);
  // Another user has put the application there: it is not offered to do it by itself.
  chmodSync(path.dirname(old.folder), 0o555);
  await owner.call('update.check');
  await until('the check', async () => (await now()).doing === null && (await now()).offer?.application === undefined);
  chmodSync(path.dirname(old.folder), 0o755);
  // It became so only afterwards: it says why, and the one before stays.
  server.offer('2.3.0', { protocol: PROTOCOL + 1, application: good.application });
  server.files.set(good.name, good.bytes);
  await owner.call('update.update');
  await until('the restart', () => restarts.length === 1);
  chmodSync(path.dirname(old.folder), 0o555);
  await program.stop();
  chmodSync(path.dirname(old.folder), 0o755);
  expect(saysOf(old.folder)).toBe('old');
  const again = await begin({ home, release: built, application: { id: 'old', folder: old.folder }, restart: () => {} });
  const page = await open(again.program);
  await page.getByText('could not take the place of this one: nothing may be changed in').waitFor();
  await page.getByRole('button', { name: 'Try again' }).waitFor();
  await shot(page, 'application-failed');
}, 40_000);

test('a newer one that has come after the check is what is downloaded', async () => {
  const server = await updates();
  const { setting, owner, now } = await begin();
  await setting('auto', false);
  await setting('server', server.url);
  server.offer('1.1.0');
  await owner.call('update.check');
  await until('the offer', async () => (await now()).offer?.version === '1.1.0');
  server.files.clear();
  server.offer('1.2.0');
  await owner.call('update.update');
  await until('the newer one', async () => (await now().catch(() => null))?.releases?.current.version === '1.2.0');
  expect((await now()).error).toBeNull();
});

test('it looks by itself once a day, if it may', async () => {
  const server = await updates();
  server.offer('1.1.0');
  const { program, setting, owner, now } = await begin();
  await setting('auto', false);
  await setting('server', server.url);
  await Bun.sleep(200);
  expect(server.asked).toHaveLength(0);
  await setting('auto', true);
  await until('the offer', async () => (await now()).offer?.version === '1.1.0');
  // The next core knows it still and does not ask again.
  await owner.call('core.restart');
  const { pid } = program.running!;
  await until('another core', async () => program.running && program.running.pid !== pid && (await now()).offer?.version === '1.1.0');
  await Bun.sleep(200);
  expect(server.asked).toHaveLength(1);
  const page = await browser.newPage();
  stops.push(() => page.close());
  await page.goto(`${program.url}/#${program.token}`);
  await page.getByRole('button', { name: 'Version 1.1.0 is there' }).click();
  await page.getByRole('heading', { name: 'Updates' }).waitFor();
});

test('the compiled program has the key in it and takes a release that was made by the script', async () => {
  const server = await updates();
  const key = path.join(folder, 'key.pem');
  const out = path.join(folder, 'packed');
  writeFileSync(key, KEY);
  writeFileSync(path.join(folder, 'new.md'), 'Packed');
  const script = (...args: string[]) => Bun.spawnSync([process.execPath, path.join(import.meta.dir, '../scripts/pack.ts'), ...args], { cwd: folder, env: { ...process.env, VIBENESS_RELEASE_KEY: '' } });
  expect(script('--version', '3.0.0').stderr.toString()).toContain('Usage');
  expect(script('--new-key', path.join(import.meta.dir, 'key.pem')).exitCode).not.toBe(0);
  expect(existsSync(path.join(import.meta.dir, 'key.pem'))).toBe(false);
  expect(script('--version', '3.0.0', '--key', key, '--notes', path.join(folder, 'new.md'), '--out', out).exitCode).toBe(0);
  // Made once more, from another folder: the same.
  expect(script('--version', '3.0.0', '--key', key, '--notes', path.join(folder, 'new.md'), '--out', `${out}/again`).exitCode).toBe(0);
  for (const name of ['latest.json', 'vibeness-3.0.0.release']) {
    server.files.set(name, readFileSync(path.join(out, name)));
    expect(readFileSync(path.join(out, 'again', name)).equals(server.files.get(name)!)).toBe(true);
  }
  const file = path.join(folder, 'vibeness');
  await Bun.$`bun build ${path.join(import.meta.dir, '../src/program/main.ts')} --compile --define RELEASE_KEY=${JSON.stringify(publicOf(KEY))} --define UPDATE_SERVER=${JSON.stringify(server.url)} --outfile ${file}`.quiet();
  const home = path.join(folder, 'home');
  mkdirSync(home);
  const child = Bun.spawn([file, '--release', built, '--home', home, '--port', String(await freePort())], { cwd: '/', env: { PATH: '/usr/bin:/bin', HOME: home }, stdout: 'pipe' });
  stops.push(async () => (child.kill('SIGTERM'), await child.exited));
  const { value } = await child.stdout.getReader().read();
  const [url, token] = new TextDecoder().decode(value).trim().split('/#');
  const owner = new Remote(url!, token!);
  const now = async () => (await owner.states())['update.now'] as Now;
  // Nobody has named a server: it is the one that was built in.
  await until('the offer', async () => (await now()).offer?.notes === 'Packed');
  await owner.call('update.update');
  await until('the new version', async () => (await owner.states()).hello.version === '3.0.0');
}, 40_000);
