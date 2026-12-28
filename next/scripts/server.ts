/**
 * Builds what a server needs, with the version of the checkout: `bun run server [--target bun-linux-x64]`. In `dist/server` are the
 * program, its first release, and a unit for systemd. Desktops built with the same key (`bun run app`) bring it to newer versions.
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { $ } from 'bun';
import { publicOf, seal } from '../src/program/releases.ts';
import { devKey, releaseKey } from './keys.ts';
import { buildRelease } from './release.ts';

const ROOT = path.join(import.meta.dir, '..');
const OUT = path.join(ROOT, 'dist/server');
const at = process.argv.indexOf('--target');
const target = at === -1 ? 'bun-linux-x64' : process.argv[at + 1]!;
const key = releaseKey() ?? devKey();

const [count, commit] = await Promise.all([$`git rev-list --count HEAD`.cwd(ROOT).text(), $`git rev-parse --short HEAD`.cwd(ROOT).text()]);
const version = `0.0.1-dev.${count.trim()}.${commit.trim()}`;
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
await Promise.all([
  buildRelease(path.join(OUT, 'release'), version).then((release) => seal(release, key)),
  $`bun build ${path.join(ROOT, 'src/program/main.ts')} --compile --target=${target} --define RELEASE_KEY=${JSON.stringify(publicOf(key))} --outfile ${path.join(OUT, 'vibeness-next')}`.quiet(),
]);
writeFileSync(
  path.join(OUT, 'vibeness-next.service'),
  `[Unit]
Description=Vibeness: agents of this computer, for desktops from outside
After=network-online.target
Wants=network-online.target

[Service]
# Everything lies in /opt/vibeness-next, and /usr/local/bin/vibeness-next leads to the program.
ExecStart=/opt/vibeness-next/vibeness-next --serve --release /opt/vibeness-next/release
Environment=HOME=%h
Restart=always
RestartSec=3
# Agents are its children: they end with it, and get a moment to.
TimeoutStopSec=20

[Install]
WantedBy=multi-user.target
`,
);
console.log(`${OUT}\n${version} for ${target}`);
