import { spawn, type ChildProcess } from 'node:child_process';
import { accessSync, constants } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { World } from './world.ts';
import { SCENARIOS } from './scenarios.ts';

export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const DESKTOP_ROOT = path.join(REPO_ROOT, 'apps', 'desktop');
const SERVER_ENTRY = path.join(DESKTOP_ROOT, 'src/server/index.ts');

export interface CoreOptions {
  /** Complete environment of the process; the caller decides what is inherited. */
  env: Record<string, string | undefined>;
  cwd: string;
  /** Restart on source changes. */
  watch?: boolean;
  /** Path to a compiled `vibeness-server`; runs the sources with Bun when omitted. */
  binary?: string;
  onOutput?: (text: string) => void;
}

export interface RunningCore {
  url: string;
  port: number;
  process: ChildProcess;
  /** Calls the core API with its session token. */
  api<T = Record<string, unknown>>(route: string, init?: { method?: string; body?: unknown }): Promise<T>;
  stop(): Promise<void>;
}

export async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });
}

/** Starts one Bun core on a free port and waits until it answers. */
export async function startCore(opts: CoreOptions): Promise<RunningCore> {
  const port = await findFreePort();
  const url = `http://127.0.0.1:${port}`;
  const [command, args] = opts.binary
    ? [opts.binary, []]
    : [
        process.versions.bun ? process.execPath : 'bun',
        [...(opts.watch ? ['--watch', '--no-clear-screen'] : []), SERVER_ENTRY],
      ];

  let output = '';
  const collect = (chunk: Buffer) => {
    const text = chunk.toString();
    output = (output + text).slice(-8000);
    opts.onOutput?.(text);
  };
  // The child gets its own process group, so agents and shells it starts die with it.
  const child = spawn(resolveCommand(command), args, {
    cwd: opts.cwd,
    env: { ...opts.env, VIBENESS_PORT: String(port), VIBENESS_DEV_BOOTSTRAP: '1' } as NodeJS.ProcessEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  child.stdout.on('data', collect);
  child.stderr.on('data', collect);
  let failure: Error | null = null;
  child.once('error', (err) => {
    failure = err;
  });

  const stop = () => stopProcessGroup(child);
  const deadline = Date.now() + 20_000;
  while (true) {
    if (failure || child.exitCode !== null || Date.now() > deadline) {
      await stop();
      throw new Error(`Vibeness core did not start (exit ${child.exitCode}): ${failure ?? ''}\n${output}`);
    }
    const ok = await fetch(`${url}/__vibeness/health`).then((r) => r.ok, () => false);
    if (ok) break;
    await sleep(50);
  }

  const api: RunningCore['api'] = async <T,>(
    route: string,
    init: { method?: string; body?: unknown } = {},
  ) => {
    // Read the token every time: a core in watch mode gets a new one after each restart.
    const { token } = (await (await fetch(`${url}/__vibeness/dev-bootstrap`)).json()) as { token: string };
    const res = await fetch(`${url}/__vibeness/api${route}`, {
      method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: { 'Content-Type': 'application/json', 'x-vibeness-token': token },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    if (!res.ok) throw new Error(`${route} -> ${res.status}: ${await res.text()}`);
    return (await res.json()) as T;
  };
  return { url, port, process: child, api, stop };
}

/**
 * Starts the core of a fake world, plus a second "remote machine" when the scenario needs one.
 * Pass only additions such as `VIBENESS_UI_DIR` in `env`: the rest comes from the world.
 */
export async function startWorldCore(
  world: World,
  opts: Partial<CoreOptions> = {},
): Promise<RunningCore> {
  const base = { ...opts, cwd: world.workspace };
  const core = await startCore({ ...base, env: { ...world.env, ...opts.env } });
  if (!('remoteHost' in SCENARIOS[world.scenario])) return core;

  try {
    const remoteEnv = {
      ...world.env,
      ...opts.env,
      VIBENESS_HOME: path.join(world.home, '.vibeness-remote'),
      VIBENESS_HOST_NAME: 'fake-server',
      VIBENESS_DAEMON: '1',
    };
    const remote = await startCore({ ...base, env: remoteEnv });
    const stopBoth = async () => {
      await Promise.all([core.stop(), remote.stop()]);
    };
    const { pairingToken } = await remote.api<{ pairingToken: string }>('/host/pair-token', {
      body: { mode: 'direct', directUrl: remote.url },
    });
    const { hosts } = await core.api<{ hosts: Array<{ id: string }> }>('/hosts');
    for (const host of hosts) await core.api(`/hosts?id=${host.id}`, { method: 'DELETE' });
    await core.api('/hosts', { body: { pairingToken } });
    return { ...core, stop: stopBoth };
  } catch (err) {
    await core.stop();
    throw err;
  }
}

/** `spawn` would look the command up in the child's PATH, which a fake world restricts. */
function resolveCommand(command: string): string {
  if (command !== 'bun') return command;
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    const candidate = path.join(dir, 'bun');
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // keep looking
    }
  }
  return command;
}

export async function stopProcessGroup(child: ChildProcess): Promise<void> {
  if (!child.pid) return;
  const signal = (name: NodeJS.Signals) => {
    try {
      process.kill(-child.pid!, name);
      return true;
    } catch {
      return false;
    }
  };
  if (!signal('SIGTERM')) return;
  for (let i = 0; i < 40 && signal(0 as unknown as NodeJS.Signals); i++) await sleep(50);
  signal('SIGKILL');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
