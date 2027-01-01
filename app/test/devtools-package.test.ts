import { afterAll, beforeAll, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';
import { buildPackage } from '../scripts/devtools-package.ts';
import { withPanel } from './devtools.ts';
import { AGENT, drop, freePort, temp, until, writeFeature } from './help.ts';

const MODULES = path.join(import.meta.dir, '../../node_modules');
let folder: string;
let browser: Browser;
const children: Array<ReturnType<typeof Bun.spawn>> = [];
beforeAll(async () => {
  folder = realpathSync(temp());
  await buildPackage(path.join(folder, 'package'), '9.9.9');
  // As it comes from the registry.
  execFileSync('npm', ['pack', '--offline', '--cache', path.join(folder, 'npm'), '--pack-destination', folder], { cwd: path.join(folder, 'package'), stdio: 'ignore' });
  browser = await chromium.launch();
}, 60_000);
afterAll(async () => {
  for (const child of children) child.kill();
  await browser.close();
  drop(folder);
});

/** What `npm install` would do. The test has no network, so what the package needs is that of this repository. */
function install(at: string, ...others: string[]): string {
  const own = path.join(at, 'node_modules/@vibeness/devtools');
  mkdirSync(own, { recursive: true });
  execFileSync('tar', ['-xzf', path.join(folder, 'vibeness-devtools-9.9.9.tgz'), '-C', own, '--strip-components', '1']);
  for (const name of others) {
    mkdirSync(path.dirname(path.join(at, 'node_modules', name)), { recursive: true });
    symlinkSync(path.join(MODULES, name), path.join(at, 'node_modules', name));
  }
  return own;
}
/** The tool that the README shows. */
const readme = () => {
  const [ui, core] = [...readFileSync(path.join(folder, 'package/README.md'), 'utf8').matchAll(/```tsx?\n([\s\S]*?)```/g)].map((m) => m[1]!).filter((text) => text.includes('@vibeness/sdk'));
  return { 'ui.tsx': ui!, 'core.ts': core! };
};

test('installed in a project with Vite, on Node: the panel, a chat, a tool with types, and nothing in what is built', async () => {
  const project = path.join(folder, 'shop');
  install(project, 'vite', 'typescript', '@types/react', 'csstype');
  const files = {
    'package.json': '{ "name": "shop", "private": true, "type": "module" }',
    'index.html': '<!doctype html><html><head><title>Shop</title></head><body><h1>Shop</h1><script type="module" src="/main.ts"></script></body></html>',
    'main.ts': 'document.body.dataset.shop = "open";',
    'price.ts': 'export const price = (n: number): string => `${n} €`;',
    'vite.config.ts': `import { defineConfig } from 'vite';\nimport { vibenessWebDevtools } from '@vibeness/devtools';\nexport default defineConfig({ plugins: [vibenessWebDevtools({ agent: ${JSON.stringify({ ...AGENT, args: [...AGENT.args, '--offers', 'config'], careful: { mode: 'ask' } })} })] });`,
    '.vibeness/tsconfig.json': '{ "extends": "@vibeness/devtools/tsconfig.json" }',
  };
  mkdirSync(path.join(project, '.vibeness'));
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(project, name), text);
  writeFeature(path.join(project, '.vibeness/features'), 'page-theme', readme(), { name: 'Page theme' });

  writeFeature(path.join(project, '.vibeness/features'), 'price', { 'ui.tsx': "import { Card, feature } from '@vibeness/sdk/window'; import { price } from '@project/price'; export default feature((v) => { v.add(Card, { title: 'Price', render: () => <b>{price(42)}</b> }, { name: 'card' }); });" }, { name: 'Price' });

  const port = await freePort();
  const home = path.join(folder, 'user');
  children.push(Bun.spawn(['node', 'node_modules/vite/bin/vite.js', '--port', String(port), '--strictPort'], { cwd: project, env: { ...process.env, NODE_ENV: undefined, VIBENESS_HOME: home }, stdout: 'ignore', stderr: 'inherit' }));
  const url = `http://localhost:${port}`;
  await until('the dev server', async () => (await fetch(`${url}/__vibeness/panel`)).ok, 20_000);
  const page = await browser.newPage({ colorScheme: 'light' });
  page.setDefaultTimeout(8_000);
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(e.message));
  await withPanel(page);
  await page.goto(url);
  const panel = page.frameLocator('iframe[title=Vibeness]');
  await panel.getByLabel('Message', { exact: true }).fill('tool page-theme_reset');
  await panel.getByLabel('Message', { exact: true }).press('Enter');
  await panel.getByRole('log').getByText('done').waitFor();
  await panel.getByRole('button', { name: /^Tools/ }).click();
  await panel.getByText('42 €', { exact: true }).waitFor();
  await panel.getByRole('button', { name: 'Dark', exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.style.colorScheme)).toBe('dark');
  expect(problems).toEqual([]);
  await page.close();
  expect(readdirSync(path.join(home, 'devtools'))).toEqual([expect.stringMatching(/^shop-/)]);

  // The config and the tools have types, and a mistake is found.
  const tsc = (...args: string[]) => {
    const { exitCode, stdout } = Bun.spawnSync(['node', 'node_modules/typescript/bin/tsc', ...args], { cwd: project });
    return { exitCode, out: stdout.toString() };
  };
  expect(tsc('-p', '.vibeness')).toEqual({ exitCode: 0, out: '' });
  expect(tsc('--noEmit', '--strict', '--module', 'esnext', '--moduleResolution', 'bundler', '--target', 'es2022', '--skipLibCheck', 'vite.config.ts').out).toBe('');
  writeFeature(path.join(project, '.vibeness/features'), 'wrong', { 'ui.tsx': "import { Button } from '@vibeness/ui'; import { Card, feature } from '@vibeness/sdk/window'; export default feature((v) => { v.add(Card, { titel: 'x', render: () => <Button variant=\"loud\" /> }); });" });
  const { out } = tsc('-p', '.vibeness');
  expect(out).toContain('titel');
  expect(out).toContain('loud');

  execFileSync('node', ['node_modules/vite/bin/vite.js', 'build', '--logLevel', 'error'], { cwd: project, env: { ...process.env, NODE_ENV: undefined } });
  const built = [...new Bun.Glob('**/*').scanSync(path.join(project, 'dist'))];
  expect(built.length).toBeGreaterThan(1);
  for (const name of built) expect(readFileSync(path.join(project, 'dist', name), 'utf8')).not.toMatch(/vibeness/i);
}, 60_000);

test('its command goes in front of a server without Vite, on Node and on Bun', async () => {
  const shop = http.createServer((_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<html><head><title>Plain</title></head><body><h1>Plain</h1></body></html>'));
  await new Promise<void>((r) => shop.listen(0, '127.0.0.1', r));
  const target = `http://localhost:${(shop.address() as AddressInfo).port}`;
  // Vite came with the package, and the project knows nothing of it.
  const cli = path.join(install(path.join(folder, 'npx'), 'vite'), 'dist/devtools/cli.js');
  for (const runtime of ['node', 'bun']) {
    const project = path.join(folder, `plain-${runtime}`);
    mkdirSync(project);
    writeFeature(path.join(project, '.vibeness/features'), 'page-theme', readme(), { name: 'Page theme' });
    const port = await freePort();
    const child = Bun.spawn([runtime, cli, '--proxy', target, '--port', String(port), '--cwd', project, '--trust'], { env: { ...process.env, VIBENESS_HOME: path.join(folder, `user-${runtime}`) }, stdout: 'pipe', stderr: 'inherit' });
    children.push(child);
    await until('the panel', async () => (await fetch(`http://localhost:${port}/__vibeness/panel`)).ok, 15_000);
    const page = await browser.newPage();
    page.setDefaultTimeout(8_000);
    await withPanel(page);
    await page.goto(`http://localhost:${port}/`);
    const panel = page.frameLocator('iframe[title=Vibeness]');
    // Nobody has said which agent, so that comes first; the ones of this test are only half there.
    await panel.getByRole('heading', { name: 'Who should answer?' }).waitFor();
    await panel.getByRole('button', { name: /^Codex/ }).click();
    await panel.getByRole('button', { name: 'Start' }).click();
    await panel.getByRole('button', { name: /^Tools/ }).click();
    await panel.getByRole('button', { name: 'Light', exact: true }).click();
    await page.close();
    child.kill('SIGTERM');
    expect(await child.exited).toBe(0);
    expect(await new Response(child.stdout).text()).toContain(`http://localhost:${port}/`);
  }
  const say = (...args: string[]) => {
    const { exitCode, stdout, stderr } = Bun.spawnSync(['node', cli, ...args]);
    return [exitCode, `${stdout}${stderr}`.trim()];
  };
  expect(say('--version')).toEqual([0, '9.9.9']);
  expect(say('--help')).toEqual([0, expect.stringContaining('--proxy')]);
  expect(say()).toEqual([1, expect.stringContaining('--proxy')]);
  expect(say('--what')).toEqual([1, expect.stringContaining('--what')]);
  expect(say('https://example.com')).toEqual([1, expect.stringContaining('not on this computer')]);
  expect(say('localhost:3000', '--port', 'x')).toEqual([1, 'x is no port']);
  shop.close();
}, 60_000);

test('nothing of the computer it was built on is in it', () => {
  const at = path.join(folder, 'package');
  const names = [...new Bun.Glob('**/*').scanSync(at)];
  expect(names.filter((name) => /core[\\/]main\.js|\.test\./.test(name))).toEqual([]);
  for (const name of names) {
    const text = readFileSync(path.join(at, name), 'utf8');
    for (const own of [os.homedir(), path.join(import.meta.dir, '../..'), folder]) expect([name, text.includes(own)]).toEqual([name, false]);
  }
});
