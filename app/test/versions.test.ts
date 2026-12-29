import { afterAll, beforeAll, expect, test } from 'bun:test';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildRelease } from '../scripts/release.ts';
import { supports } from '../src/base/features.ts';
import { TALK } from '../src/hosts/link.ts';
import { OLDEST_BUN, PROTOCOL } from '../src/program/messages.ts';
import { Program } from '../src/program/program.ts';
import { AGENT, drop, freePort, temp } from './help.ts';

let folder: string;
beforeAll(() => void (folder = temp()));
afterAll(() => drop(folder));

test('features of every version of the API run, and those of a later one do not', () => {
  expect([1, 2, 3, 4, 0, 1.5, undefined, '3'].map((api) => supports(api, 3))).toEqual([true, true, true, false, false, false, false, false]);
  expect([0, 1, 2].map((api) => supports(api, 1))).toEqual([false, true, false]);
});

test('a release that needs a newer program is refused, and nothing changes', async () => {
  const release = await buildRelease(path.join(folder, '1'), '1');
  const about = JSON.parse(readFileSync(path.join(release, 'release.json'), 'utf8'));
  expect(about).toEqual({ version: '1', protocol: PROTOCOL, bun: OLDEST_BUN, talk: TALK });
  const newer = path.join(folder, '2');
  cpSync(release, newer, { recursive: true });
  writeFileSync(path.join(newer, 'release.json'), JSON.stringify({ version: '2', protocol: PROTOCOL + 1 }));
  const log: string[] = [];
  const program = new Program({ unsigned: true, home: path.join(folder, 'home'), release, port: await freePort(), agent: AGENT, log: (t) => log.push(t) });
  await program.start();
  const { pid } = program.running!;
  expect(await program.use(newer)).toBe(false);
  expect(log.join()).toContain('needs a newer program');
  expect(await program.use(path.join(folder, 'missing'))).toBe(false);
  expect(program.running).toMatchObject({ release, pid });
  await program.stop();
  // Also when it is the one to start with, as after going back to an older program.
  writeFileSync(path.join(folder, 'home', 'release.json'), JSON.stringify({ current: newer, previous: release }));
  await startsAgain(release, log);
});

async function startsAgain(release: string, log: string[]) {
  const program = new Program({ unsigned: true, home: path.join(folder, 'home'), release, port: await freePort(), agent: AGENT, log: (t) => log.push(t) });
  await program.start();
  expect(program.running).toMatchObject({ release, safe: false });
  await program.stop();
}
