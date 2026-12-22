import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findFreePort, REPO_ROOT, stopProcessGroup } from './core.ts';

export interface RunningRelay {
  url: string;
  stop(): Promise<void>;
}

/** Runs the real relay (`apps/relay`) locally, with throwaway storage. */
export async function startRelay(): Promise<RunningRelay> {
  const [port, inspectorPort] = [await findFreePort(), await findFreePort()];
  const state = mkdtempSync(path.join(os.tmpdir(), 'vibeness-relay-'));
  const args = ['dev', '--ip', '127.0.0.1', '--port', String(port)];
  let output = '';
  const child = spawn(
    path.join(REPO_ROOT, 'node_modules/.bin/wrangler'),
    [...args, '--inspector-port', String(inspectorPort), '--persist-to', state],
    {
      cwd: path.join(REPO_ROOT, 'apps/relay'),
      env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    },
  );
  const collect = (chunk: Buffer) => {
    output = (output + chunk.toString()).slice(-8000);
  };
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  child.once('error', (err) => {
    output += String(err);
  });
  const stop = async () => {
    await stopProcessGroup(child);
    rmSync(state, { recursive: true, force: true });
  };

  const deadline = Date.now() + 25_000;
  while (!(await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.ok, () => false))) {
    if (child.exitCode !== null || Date.now() > deadline) {
      await stop();
      throw new Error(`The relay did not start (exit ${child.exitCode})\n${output}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { url: `ws://127.0.0.1:${port}`, stop };
}
