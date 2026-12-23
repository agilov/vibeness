/**
 * Starts the whole development environment: world gateway, cores and Vite with Web DevTools.
 *
 *   bun run dev                     real world
 *   bun run dev --fake [scenario]   fake world, real data is never opened
 */
import { REPO_ROOT, isScenarioName } from '@vibeness/testkit';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { WorldGateway } from '../dev/world-gateway.ts';

const DESKTOP_ROOT = path.resolve(import.meta.dir, '..');
const GATEWAY_PORT = process.env.VIBENESS_PORT || '1421';
const UI_PORT = process.env.VIBENESS_UI_PORT || '1420';

const fakeFlag = process.argv.indexOf('--fake');
const requested = fakeFlag === -1 ? undefined : process.argv[fakeFlag + 1];
if (requested !== undefined && !isScenarioName(requested)) {
  console.error(`Unknown scenario "${requested}". Run \`bun run world list\` to see them.`);
  process.exit(1);
}

// The app uses Web DevTools the way any other project does: as a built package.
const webDevtools = path.join(REPO_ROOT, 'packages/devtools');
if (!existsSync(path.join(webDevtools, 'dist/panel/devtools-panel.html'))) {
  console.log('Building Web DevTools (first run only)…');
  const built = spawnSync('bun', ['run', 'build'], { cwd: webDevtools, stdio: 'inherit' });
  if (built.status !== 0) process.exit(built.status ?? 1);
}

const gateway = new WorldGateway({
  active: fakeFlag === -1 ? 'real' : 'fake',
  scenario: requested,
  // The answer to this request may still have to go through Vite.
  restartUi: () => void setTimeout(() => ui.kill('SIGTERM'), 200),
});
gateway.listen(Number(GATEWAY_PORT));

// Vite allows one dev server per project. A second instance needs its own ports and cache.
const secondInstance = process.env.VIBENESS_VITE_CACHE_DIR ? ['--bypass-lock'] : [];
const startUi = () => spawn('bun', ['x', 'vite', '--port', UI_PORT, '--strictPort', ...secondInstance], {
  cwd: DESKTOP_ROOT,
  stdio: 'inherit',
  env: { ...process.env, VIBENESS_PORT: GATEWAY_PORT },
});

let ui = startUi();

let stopping = false;
const shutdown = async (code: number) => {
  if (stopping) return;
  stopping = true;
  ui.kill('SIGTERM');
  await gateway.stop();
  process.exit(code);
};
/** Vite ends when it crashes or is restarted. The cores and their agents go on meanwhile. */
const keepUi = () => {
  const started = Date.now();
  ui.once('exit', (code) => {
    if (stopping) return;
    // It cannot start at all, for example because the port is taken.
    if (Date.now() - started < 3_000) return void shutdown(code || 1);
    console.log('Starting Vite again…');
    ui = startUi();
    keepUi();
  });
};
keepUi();
process.once('SIGINT', () => void shutdown(0));
process.once('SIGTERM', () => void shutdown(0));
