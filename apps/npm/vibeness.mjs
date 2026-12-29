#!/usr/bin/env node
/** `npx vibeness`: installs the application, or on Linux the program for a server, or brings it up to date. The same script as on https://vibeness.app. */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin' && process.platform !== 'linux') {
  console.error('Vibeness runs on macOS, and on servers with Linux. Elsewhere it runs from source: https://github.com/agilov/vibeness');
  process.exit(1);
}
const script = [fileURLToPath(new URL('install.sh', import.meta.url))];
let { status, error } = spawnSync('bash', script, { stdio: 'inherit' });
// Alpine has only a plain shell, and that is enough.
if (error?.code === 'ENOENT') ({ status } = spawnSync('sh', script, { stdio: 'inherit' }));
process.exit(status ?? 1);
