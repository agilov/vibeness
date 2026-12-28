import path from 'node:path';
import { AGENT, freePort, until } from './help.ts';

export const SITE = path.join(import.meta.dir, 'site');

/** The site in its dev server, on Node. */
export async function startSite(release: string, home: string, desktop = `${home}-desktop`) {
  const port = await freePort();
  const vite = path.join(import.meta.dir, '../../node_modules/vite/bin/vite.js');
  const child = Bun.spawn(['node', vite], {
    cwd: SITE,
    env: { ...process.env, NODE_ENV: undefined, RELEASE: release, DEVTOOLS_HOME: home, VIBENESS_NEXT_HOME: desktop, PORT: String(port), AGENT_FILE: AGENT.args[0]! },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const url = `http://127.0.0.1:${port}`;
  await until('the dev server', async () => (await fetch(`${url}/__vibeness/panel`)).ok, 15_000);
  const token = /"token":"(\w+)"/.exec(await (await fetch(`${url}/__vibeness/panel`)).text())![1]!;
  return { url, core: `${url}/__vibeness`, token, stop: () => child.kill() };
}
