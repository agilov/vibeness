import { cpSync, existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
import type { Page } from 'playwright';
import { AGENT, freePort, until } from './help.ts';

export const SITE = path.join(import.meta.dir, 'site');

/** For whoever changes its files, or must not see its server begin anew when others touch the config. Inside of here, where the packages are found. */
export function copySite(): string {
  const dist = path.join(import.meta.dir, '../dist');
  mkdirSync(dist, { recursive: true });
  const copy = mkdtempSync(path.join(dist, 'site-'));
  cpSync(SITE, copy, { recursive: true });
  return copy;
}

/** The panel is open, as for somebody who has used it before. At a first visit there is only the crystal. */
export const withPanel = (page: Page) =>
  page.addInitScript(() => {
    if (window === window.top && !localStorage.getItem('vibeness:shell')) localStorage.setItem('vibeness:shell', '{"folded":false}');
  });

/** The site in its dev server, on Node. */
export async function startSite(release: string, home: string, cwd = SITE, desktop = `${home}-desktop`, env: Record<string, string | undefined> = {}) {
  const port = await freePort();
  const vite = path.join(import.meta.dir, '../../node_modules/vite/bin/vite.js');
  // Another project has no config of its own.
  const config = existsSync(path.join(cwd, 'vite.config.mjs')) ? [] : [cwd, '--config', path.join(SITE, 'vite.config.mjs')];
  const child = Bun.spawn(['node', vite, ...config], {
    cwd,
    env: { ...process.env, NODE_ENV: undefined, RELEASE: release, DEVTOOLS_HOME: home, VIBENESS_NEXT_HOME: desktop, PORT: String(port), AGENT_FILE: AGENT.args[0]!, ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const url = `http://127.0.0.1:${port}`;
  await until('the dev server', async () => (await fetch(`${url}/__vibeness/panel`)).ok, 15_000);
  const token = /"token":"(\w+)"/.exec(await (await fetch(`${url}/__vibeness/panel`)).text())![1]!;
  return { url, core: `${url}/__vibeness`, token, stop: () => child.kill() };
}
