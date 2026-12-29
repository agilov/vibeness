#!/usr/bin/env node
/** `npx vibeness`: installs the application, or brings it up to date. The same script as on https://vibeness.app. */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') {
  console.error('There is only a Vibeness for macOS so far. Elsewhere it runs from source: https://github.com/agilov/vibeness');
  process.exit(1);
}
const { status } = spawnSync('bash', [fileURLToPath(new URL('install.sh', import.meta.url))], { stdio: 'inherit' });
process.exit(status ?? 1);
