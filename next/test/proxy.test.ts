import { afterAll, beforeAll, expect, test } from 'bun:test';
import { mkdirSync } from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { chromium, type Browser } from 'playwright';
import { buildRelease } from '../scripts/release.ts';
import { startProxy } from '../src/devtools/proxy.ts';
import { withPanel } from './devtools.ts';
import { AGENT, drop, temp, until, writeFeature } from './help.ts';

let folder: string;
let release: string;
let browser: Browser;
let shop: http.Server;
let at: string;
const seen: http.IncomingHttpHeaders[] = [];
/** A server that knows nothing of us, and has every header that could keep us out. */
beforeAll(async () => {
  folder = temp();
  // The proxy runs in this process, and must not find the home of whoever runs the tests.
  process.env.VIBENESS_NEXT_HOME = path.join(folder, 'desktop');
  release = await buildRelease(path.join(folder, 'r'), '1');
  browser = await chromium.launch();
  shop = http.createServer((req, res) => {
    seen.push(req.headers);
    if (req.url === '/old') return void res.writeHead(302, { location: `${at}/new?x=1`, 'set-cookie': 'sid=1; Domain=example.com; Secure; SameSite=None; Path=/' }).end();
    if (req.url === '/elsewhere') return void res.writeHead(302, { location: 'https://example.com/' }).end();
    if (req.url === '/data') return void res.writeHead(200, { 'content-type': 'application/json', 'content-length': 7 }).end('{"a":1}');
    if (req.url === '/echo') return void req.pipe(res.writeHead(200, { 'content-type': 'text/plain' }));
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-encoding': 'gzip', etag: '"1"', 'content-security-policy': "default-src 'none'; frame-ancestors 'none'", 'x-frame-options': 'DENY', 'cross-origin-opener-policy': 'same-origin' });
    // Not every `</body>` is the end, and a `$&` is only text.
    res.end(gzipSync("<!doctype html><html><head><title>Shop</title></head><body><h1>Without Vite $&</h1><script>const s = '</body>';</script></body></html>"));
  });
  await new Promise<void>((r) => shop.listen(0, '127.0.0.1', r));
  at = `http://127.0.0.1:${(shop.address() as AddressInfo).port}`;
}, 30_000);
afterAll(async () => {
  shop.closeAllConnections();
  shop.close();
  await browser.close();
  drop(folder);
});

test('in front of any server: its pages with the panel, a chat, and a tool, without Vite', async () => {
  const project = path.join(folder, 'project');
  mkdirSync(project);
  writeFeature(path.join(project, '.vibeness/local/features'), 'hello', {
    'ui.tsx': "import { feature } from '@vibeness/sdk/window'; import { Card } from '@vibeness/sdk/window'; export default feature((v) => { v.add(Card, { title: 'Hello', render: () => <button onClick={() => void v.call('hi')}>{window.parent.document.title}</button> }, { name: 'card' }); });",
    'core.ts': "import { feature } from '@vibeness/sdk'; export default feature((v) => v.action('hi', () => 1));",
  });
  const { url, stop } = await startProxy({ target: at, port: 0, project, trust: true, release, home: path.join(folder, 'home'), agent: { ...AGENT, args: [...AGENT.args, '--offers', 'config'], careful: { mode: 'ask' } } });
  const page = await browser.newPage();
  page.setDefaultTimeout(5_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await withPanel(page);
  await page.goto(`${url}old`);
  // It stays here, and the cookie holds here.
  expect(page.url()).toBe(`${url}new?x=1`);
  expect((await page.context().cookies()).map((c) => [c.name, c.secure])).toEqual([['sid', false]]);
  await page.getByRole('heading', { name: 'Without Vite $&' }).waitFor();
  const panel = page.frameLocator('iframe[title=Vibeness]');
  await panel.getByLabel('Message', { exact: true }).fill('hello');
  await panel.getByLabel('Message', { exact: true }).press('Enter');
  await panel.getByRole('log').getByText('hello (1)').waitFor();
  await panel.getByRole('button', { name: /^Tools/ }).click();
  await panel.getByRole('button', { name: 'Shop', exact: true }).click();
  expect(problems).toEqual([]);
  await page.close();
  await stop();
  await expect(fetch(url)).rejects.toThrow();
}, 30_000);

test('what the server gets and gives goes through as it is', async () => {
  const { url, stop } = await startProxy({ target: at, port: 0, project: folder, trust: true, release, home: path.join(folder, 'home-2') });
  const { origin: here, port } = new URL(url);
  const get = (name: string, init: RequestInit = {}) => fetch(`${here}${name}`, { redirect: 'manual', ...init });
  const data = await get('/data');
  expect([await data.text(), data.headers.get('content-length')]).toEqual(['{"a":1}', '7']);
  expect((await get('/elsewhere')).headers.get('location')).toBe('https://example.com/');
  expect(await (await get('/echo', { method: 'POST', body: 'x'.repeat(200_000) })).text()).toHaveLength(200_000);
  const html = await get('/', { headers: { accept: 'text/html', origin: here, referer: `${here}/a`, 'if-none-match': '"1"' } });
  const text = await html.text();
  expect(text.match(/inject\.js/g)).toHaveLength(1);
  expect(text.indexOf('inject.js')).toBeLessThan(text.indexOf('<title>'));
  for (const name of ['content-security-policy', 'x-frame-options', 'cross-origin-opener-policy', 'etag', 'content-encoding']) expect(html.headers.get(name)).toBeNull();
  // The server believes that it is asked directly.
  expect(seen.at(-1)).toMatchObject({ host: new URL(at).host, origin: at, referer: `${at}/a` });
  expect(seen.at(-1)).not.toHaveProperty('if-none-match');

  // Only this computer, on both sides.
  const status = async (headers: Record<string, string>) => (await fetch(`http://127.0.0.1:${port}/__vibeness/panel`, { headers })).status;
  expect(await status({})).toBe(200);
  expect(await status({ host: 'evil.example' })).toBe(403);
  expect(await status({ 'sec-fetch-site': 'cross-site' })).toBe(403);
  for (const target of ['https://example.com', 'http://192.168.0.1:80', 'http://localhost.evil.example', 'file:///etc/passwd', 'ftp://localhost']) await expect(startProxy({ target, port: 0, project: folder, trust: true, release })).rejects.toThrow(/not on this computer|no address/);
  await stop();
}, 20_000);

test('what the page keeps open, such as live reload, goes through', async () => {
  // Without HTTP: the server of Bun could not do it.
  const live = net.createServer((socket) => {
    socket.once('data', (chunk) => {
      const [, host] = /^host: (.*)$/im.exec(`${chunk}`)!;
      const [, origin] = /^origin: (.*)$/im.exec(`${chunk}`)!;
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nx-host: ${host!.trim()}\r\nx-origin: ${origin!.trim()}\r\n\r\n`);
      socket.pipe(socket);
    });
    socket.on('error', () => {});
  });
  await new Promise<void>((r) => live.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${(live.address() as AddressInfo).port}`;
  const { url, stop } = await startProxy({ target: at, port: 0, project: folder, trust: true, release, home: path.join(folder, 'home-4') });
  const { origin: here, port } = new URL(url);
  const answer = await new Promise<string>((resolve, reject) => {
    let text = '';
    const live = net.connect(Number(port), '127.0.0.1', () => live.write(`GET /live HTTP/1.1\r\nHost: localhost:${port}\r\nConnection: upgrade\r\nUpgrade: echo\r\nOrigin: ${here}\r\n\r\n`));
    live.on('error', reject);
    live.on('data', (chunk) => {
      text += chunk;
      if (text.endsWith('\r\n\r\n')) live.write('ping');
      if (!text.endsWith('ping')) return;
      live.destroy();
      resolve(text);
    });
  });
  for (const part of ['101 Switching Protocols', `x-host: ${new URL(at).host}`, `x-origin: ${at}`]) expect(answer).toContain(part);
  await stop();
  live.close();
});

test('a server that is not there says so, and the panel is there', async () => {
  const { url, stop } = await startProxy({ target: 'http://127.0.0.1:9', port: 0, project: folder, trust: true, release, home: path.join(folder, 'home-3') });
  const answer = await fetch(url);
  expect([answer.status, await answer.text()]).toEqual([502, expect.stringContaining('http://127.0.0.1:9 does not answer')]);
  await until('the panel', async () => (await fetch(`${url}__vibeness/panel`)).ok);
  await stop();
});
