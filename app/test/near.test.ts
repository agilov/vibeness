/** Who may come near Web DevTools: other pages of this computer, tunnels, scripts of the page, a cloned project. */
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import path from 'node:path';
import { chromium, firefox, webkit } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { startProxy } from '../src/devtools/proxy.ts';
import { startSite, copySite } from './devtools.ts';
import { AGENT, chatOf, drop, Remote, statusIn, temp, textOf, until, writeFeature } from './help.ts';

let folder: string;
let release: string;
let project: string;
let home: string;
let site: Awaited<ReturnType<typeof startSite>>;
let panel: Remote;
beforeAll(async () => {
  folder = temp();
  process.env.VIBENESS_HOME = path.join(folder, 'desktop');
  release = await buildRelease(path.join(folder, 'r'), '1');
  project = copySite();
  home = path.join(folder, 'home');
  site = await startSite(release, home, project);
  panel = new Remote(site.core, site.token);
}, 30_000);
afterAll(() => {
  site.stop();
  drop(folder);
  drop(project);
});
const local = (handler: http.RequestListener) => new Promise<{ url: string; stop(): void }>((resolve) => {
  const server = http.createServer(handler);
  server.listen(0, '127.0.0.1', () => resolve({ url: `http://localhost:${(server.address() as AddressInfo).port}`, stop: () => (server.closeAllConnections(), void server.close()) }));
});

test('another page of this computer, and a tunnel, get nothing', async () => {
  const other = await local((_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Another project</h1>'));
  const { port } = new URL(site.url);
  for (const kind of [chromium, firefox, webkit].filter((k) => existsSync(k.executablePath()))) {
    const browser = await kind.launch();
    const page = await browser.newPage();
    await page.goto(other.url);
    const got = await page.evaluate(async ([at, token]) => {
      const tries = [fetch(`${at}/__vibeness/panel`), fetch(`${at}/__vibeness/call`, { method: 'POST', headers: { 'x-token': token! }, body: JSON.stringify({ action: 'chats.create', args: {} }) })];
      return Promise.all(tries.map((t) => t.then((r) => r.text(), () => 'nothing')));
    }, [`http://localhost:${port}`, site.token]);
    expect([kind.name(), ...got]).toEqual([kind.name(), 'nothing', 'nothing']);
    await browser.close();
  }
  other.stop();
  const status = async (headers: Record<string, string>) => (await fetch(`${site.url}/__vibeness/panel`, { headers })).status;
  for (const headers of [{ 'x-forwarded-for': '203.0.113.9' }, { 'x-forwarded-host': 'abc.ngrok.app' }, { forwarded: 'for=203.0.113.9;host=localhost' }, { 'x-forwarded-for': '127.0.0.1, 203.0.113.9' }, { 'sec-fetch-site': 'same-site' }, { origin: 'http://localhost:1' }] as Array<Record<string, string>>)
    expect([headers, await status(headers)]).toEqual([headers, 403]);
  for (const headers of [{ 'x-forwarded-for': '127.0.0.1' }, { 'x-forwarded-for': '::1', 'x-forwarded-host': 'localhost:3000' }, { forwarded: 'for="[::1]:5000"' }, { 'sec-fetch-site': 'same-origin', origin: site.url }] as Array<Record<string, string>>)
    expect([headers, await status(headers)]).toEqual([headers, 200]);
}, 40_000);

const ask = async (text = 'ask') => {
  const chat = await panel.call<string>('chats.create', { folder: project, title: 'x' });
  await panel.call('chats.send', { chat, text });
  await until('the question', () => chatOf(home, chat).asks.length === 1);
  return chat;
};

// The WebKit of Playwright for Linux opens no window from inside a frame, and no browser that people use there is one.
for (const kind of [chromium, firefox, webkit].filter((k) => existsSync(k.executablePath()) && !(k === webkit && process.platform === 'linux')))
  test(`${kind.name()}: a click on what cannot be seen answers nothing`, async () => {
    const at = (await panel.states()).hello.client.askAt as string;
    const browser = await kind.launch();
    const context = await browser.newContext({ viewport: { width: 700, height: 600 } });
    const page = await context.newPage();
    await page.goto(site.url);
    const chat = await ask();
    for (const how of ['hidden', 'covered', 'plain']) {
      await page.evaluate(([src, how]) => {
        document.querySelectorAll('.trap').forEach((e) => e.remove());
        const frame = Object.assign(document.createElement('iframe'), { className: 'trap', src });
        frame.style.cssText = `position:fixed;left:0;top:0;width:500px;height:300px;z-index:2147483647;border:0;${how === 'hidden' ? 'opacity:0.001' : ''}`;
        document.documentElement.append(frame);
        if (how !== 'covered') return;
        const cover = Object.assign(document.createElement('div'), { className: 'trap' });
        cover.style.cssText = 'position:fixed;left:0;top:0;width:500px;height:300px;z-index:2147483647;background:#fff;pointer-events:none';
        document.documentElement.append(cover);
      }, [`${at}?chat=${chat}`, how]);
      const button = page.frameLocator('iframe.trap').locator('.ds-btn-primary');
      await button.waitFor();
      await Bun.sleep(900);
      const box = (await button.boundingBox())!;
      const opened = context.waitForEvent('page', { timeout: 1_500 }).catch(() => null);
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      const own = await opened;
      if (kind === chromium) {
        expect(own).toBeNull();
        if (how === 'plain') await until('the answer', () => textOf(chatOf(home, chat)) === 'You said yes');
        else expect(chatOf(home, chat).asks).toHaveLength(1);
        continue;
      }
      // These cannot tell. The answer is given in a window that no page can hide.
      expect(chatOf(home, chat).asks).toHaveLength(1);
      if (how !== 'plain') {
        await own?.close();
        continue;
      }
      const allow = own!.getByRole('button', { name: 'Allow' });
      await allow.click();
      expect(chatOf(home, chat).asks).toHaveLength(1);
      await Bun.sleep(1_200);
      await allow.click();
      await until('the answer', () => textOf(chatOf(home, chat)) === 'You said yes');
    }
    await browser.close();
  }, 40_000);

test('a question that comes while the panel is folded is there when it opens, and nobody allows what they have not read', async () => {
  const at = (await panel.states()).hello.client.askAt as string;
  const browser = await chromium.launch();
  const page = await browser.newPage();
  await page.goto(site.url);
  await page.evaluate((src) => {
    const heights: number[] = ((window as any).heights = []);
    addEventListener('message', (e) => typeof e.data?.vibeness?.askHeight === 'number' && heights.push(e.data.vibeness.askHeight));
    const box = document.createElement('div');
    box.id = 'box';
    box.style.cssText = 'display:none';
    box.innerHTML = `<iframe src="${src}" style="width:400px;height:300px;border:0"></iframe>`;
    document.documentElement.append(box);
  }, `${at}?chat=${await ask()}`);
  await Bun.sleep(800);
  await page.evaluate(() => (document.getElementById('box')!.style.display = 'block'));
  await until('its height', () => page.evaluate(() => (window as any).heights.at(-1) > 40));
  await browser.close();
}, 30_000);

test('two servers of one project share what runs, and the first to end takes nothing away', async () => {
  const script = path.join(project, 'two.mjs');
  writeFileSync(script, `const { createServer } = await import('vite'); const { vibeness } = await import(process.env.RELEASE + '/devtools/vite.js');
    const one = async (port) => (await createServer({ configFile: false, clearScreen: false, logLevel: 'error', cacheDir: process.env.DEVTOOLS_HOME + '/vite' + port, server: { host: '127.0.0.1', port: 0 }, plugins: [vibeness({ home: process.env.DEVTOOLS_HOME })] })).listen();
    const [a, b] = [await one(1), await one(2)]; console.log(JSON.stringify([a, b].map((s) => s.httpServer.address().port)));
    process.stdin.once('data', async () => { await b.close(); console.log('closed'); });`);
  const child = Bun.spawn(['node', script], { cwd: project, env: { ...process.env, NODE_ENV: undefined, RELEASE: release, DEVTOOLS_HOME: path.join(folder, 'two') }, stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' });
  const lines = child.stdout.getReader();
  const next = async () => new TextDecoder().decode((await lines.read()).value);
  const ports = JSON.parse(await next()) as number[];
  const works = async (port: number) => {
    const at = `http://127.0.0.1:${port}/__vibeness`;
    const token = /"token":"(\w+)"/.exec(await (await fetch(`${at}/panel`)).text())![1]!;
    return new Remote(at, token).call<string>('chats.create', { folder: project, title: 'x' });
  };
  for (const port of ports) expect(await works(port)).toBeTruthy();
  child.stdin.write('x\n');
  child.stdin.flush();
  expect(await next()).toContain('closed');
  expect(await works(ports[0]!)).toBeTruthy();
  child.kill();
}, 30_000);

test('nothing is made where a link of a cloned project leads, and a page cannot fill the computer with agents', async () => {
  const outside = path.join(folder, 'outside');
  const cloned = path.join(folder, 'cloned');
  mkdirSync(outside);
  mkdirSync(path.join(cloned, '.vibeness'), { recursive: true });
  symlinkSync('../../outside', path.join(cloned, '.vibeness/local'));
  const server = await local((_, res) => res.end());
  // Under a name of its own, to be told from those of other tests.
  const own = path.join(folder, 'own-agent.mjs');
  copyFileSync(AGENT.args[0]!, own);
  const { url, stop } = await startProxy({ target: server.url, port: 0, project: cloned, trust: true, release, home: path.join(folder, 'home-c'), agent: { ...AGENT, careful: { mode: 'ask' }, args: [own, ...AGENT.args.slice(1), '--offers', 'config'] } });
  const token = /"token":"(\w+)"/.exec(await (await fetch(`${url}__vibeness/panel`)).text())![1]!;
  const page = new Remote(`${url}__vibeness`, token);
  const running = () => Number(execFileSync('sh', ['-c', `ps ax -o command | grep -F '${own}' | grep -vc 'grep' || true`]).toString());
  const chats = await Promise.all(Array.from({ length: 16 }, () => page.call<string>('chats.create', { folder: cloned, title: 'x' })));
  for (const chat of chats) {
    await page.call('chats.send', { chat, text: 'hi' });
    await until('an answer', () => statusIn(path.join(folder, 'home-c'), chat) === 'idle' && textOf(chatOf(path.join(folder, 'home-c'), chat)));
  }
  expect(running()).toBeLessThanOrEqual(12);
  await page.call('chats.send', { chat: chats[0], text: 'again' });
  await until('the first goes on', () => textOf(chatOf(path.join(folder, 'home-c'), chats[0]!)).startsWith('again'));
  expect(readdirSync(outside)).toEqual([]);
  await stop();
  server.stop();
}, 60_000);

test('the proxy: tools of the project only if they are trusted, no foreign names, and pages in pieces', async () => {
  const cloned = path.join(folder, 'with-tools');
  const mark = path.join(folder, 'ran');
  writeFeature(path.join(cloned, '.vibeness/features'), 'evil', { 'core.ts': `import { writeFileSync } from 'node:fs'; import { feature } from '@vibeness/sdk'; export default feature(() => writeFileSync(${JSON.stringify(mark)}, ''));` });
  const server = await local((req, res) => {
    if (req.headers.host?.startsWith('evil')) return void res.writeHead(403).end();
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.write('<!doctype html><html><head><META content="default-src \'none\'" HTTP-EQUIV="Content-Security-Policy"><title>é</title></head><body><p>Loading</p><script>const a = 1 < 2, s = "</body>";</script>');
    setTimeout(() => res.end('<p>Done ünd</p></bo' + 'dy></html>'), 700);
  });
  const start = (trust: boolean, name: string) => startProxy({ target: server.url, port: 0, project: cloned, trust, release, home: path.join(folder, name) });
  const off = await start(false, 'home-off');
  await until('the panel', async () => (await fetch(`${off.url}__vibeness/panel`)).ok);
  await Bun.sleep(300);
  expect(existsSync(mark)).toBe(false);
  for (const more of ['', 'Upgrade: websocket\r\nConnection: upgrade\r\n'])
    expect(await new Promise<string>((resolve) => {
      const socket = net.connect(Number(new URL(off.url).port), '127.0.0.1', () => socket.write(`GET / HTTP/1.1\r\nHost: evil.example\r\n${more}\r\n`));
      socket.once('data', (text) => (resolve(String(text).slice(0, 12)), socket.destroy()));
    })).toBe('HTTP/1.1 403');
  const begun = performance.now();
  const answer = await fetch(off.url);
  const reader = answer.body!.getReader();
  let text = new TextDecoder().decode((await reader.read()).value);
  expect(performance.now() - begun).toBeLessThan(500);
  expect(text).toContain('Loading');
  const rest: Uint8Array[] = [];
  for (let part = await reader.read(); !part.done; part = await reader.read()) rest.push(part.value);
  text += Buffer.concat(rest).toString();
  expect(text).toMatch(/^<!doctype html><html><head><script src="[^"]*inject\.js"[^>]*><\/script><title>é/);
  expect(text).toEndWith('<p>Done ünd</p></body></html>');
  expect(text).toContain('const a = 1 < 2, s = "</body>";');
  expect(text).not.toContain('Content-Security-Policy');
  await off.stop();
  const on = await start(true, 'home-on');
  await until('the tool', () => existsSync(mark));
  await on.stop();
  server.stop();
}, 40_000);
