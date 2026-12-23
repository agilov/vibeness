import {
  DESKTOP_ROOT,
  REPO_ROOT,
  SCENARIOS,
  World,
  isScenarioName,
  startCore,
  startWorldCore,
  type HarnessId,
  type HarnessState,
  type RunningCore,
  type Scenario,
  type ScenarioName,
  type WorldSettings,
} from '@vibeness/testkit';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildCore, CoreRunner, watchFolders, type CoreState } from './core-runner.ts';

export type WorldName = 'real' | 'fake';

const HARNESSES: HarnessId[] = ['claude', 'codex', 'agy'];
const HARNESS_STATES: HarnessState[] = ['ready', 'signed-out', 'missing'];

export interface WorldState {
  active: WorldName;
  scenario: ScenarioName;
  scenarios: Array<{ name: string; title: string; description: string }>;
  /** Whether the app runs the code that is on disk. */
  core: CoreState;
  /** Only known while the fake world exists. */
  fake: {
    dir: string;
    workspace: string;
    /** Changes with every build, so the page applies the scenario's settings once per build. */
    builtAt: number;
    appearance: { ownStyle: string[] } | null;
    harnesses: Record<HarnessId, HarnessState>;
    settings: WorldSettings;
  } | null;
}

/**
 * Development gateway: the UI always talks to one port, and the gateway forwards it to the core
 * of the active world. Cores start on first use, so a session that stays in the fake world never
 * touches real data. After a change of the code they restart when nobody is working in them.
 *
 * Web DevTools is served by Vite and does not go through here. It keeps its real agent session
 * while the app underneath is switched.
 */
export class WorldGateway {
  private active: WorldName;
  private readonly world: World;
  private built = false;
  private cores = new Map<WorldName, CoreRunner>();
  /** The same for all restarts, so open pages stay signed in. */
  private readonly token = randomBytes(24).toString('hex');
  private readonly bundles = mkdtempSync(path.join(os.tmpdir(), 'vibeness-core-'));
  private stopWatching = () => {};
  /** A file has changed, and nothing has been done about it yet. */
  private touched = false;
  private arriving: Promise<unknown> = Promise.resolve();
  private listeners = new Set<ReadableStreamDefaultController<Uint8Array>>();
  /** World changes run one at a time. */
  private queue: Promise<unknown> = Promise.resolve();
  private server: ReturnType<typeof Bun.serve> | null = null;

  constructor(private readonly opts: { active?: WorldName; scenario?: ScenarioName; restartUi?: () => void } = {}) {
    this.active = opts.active ?? 'real';
    const id = createHash('sha256').update(REPO_ROOT).digest('hex').slice(0, 8);
    const dir = process.env.VIBENESS_FAKE_WORLD_DIR || path.join(os.tmpdir(), 'vibeness-worlds', `dev-${id}`);
    this.world = new World(dir, opts.scenario ?? 'ready');
  }

  listen(port: number): number {
    this.stopWatching = watchFolders(
      [path.join(DESKTOP_ROOT, 'src/server'), path.join(REPO_ROOT, 'packages/protocol/src')],
      () => {
        this.arriving = Promise.all([...this.cores.values()].map((core) => core.changed()));
        this.touched = false;
      },
      () => (this.touched = true),
    );
    this.server = Bun.serve({
      port,
      hostname: '127.0.0.1',
      idleTimeout: 0,
      fetch: (req) => this.handle(req),
    });
    return this.server.port!;
  }

  async stop(): Promise<void> {
    void this.server?.stop(true);
    this.stopWatching();
    await Promise.all([...this.cores.values()].map((core) => core.stop()));
    rmSync(this.bundles, { recursive: true, force: true });
  }

  private ensureWorld(): World {
    if (!this.built) {
      this.world.reset();
      this.built = true;
    }
    return this.world;
  }

  private runner(name: WorldName): CoreRunner {
    const known = this.cores.get(name);
    if (known) return known;
    const onOutput = (text: string) => process.stdout.write(`[${name}] ${text}`);
    const runner = new CoreRunner({
      dir: path.join(this.bundles, name),
      build: () => buildCore(path.join(DESKTOP_ROOT, 'src/server/index.ts')),
      start: (entry) =>
        name === 'fake'
          ? startWorldCore(this.ensureWorld(), { entry, onOutput, env: { VIBENESS_TOKEN: this.token } })
          : startCore({ entry, onOutput, cwd: DESKTOP_ROOT, env: { ...process.env, VIBENESS_TOKEN: this.token } }),
      // Nothing in the fake world is worth waiting for.
      busy: async (core) => (name === 'fake' ? null : describeActivity(await core.api<Activity>('/activity'))),
      onState: () => this.notify(false),
      log: onOutput,
    });
    this.cores.set(name, runner);
    return runner;
  }

  private core(name: WorldName): Promise<RunningCore> {
    return this.runner(name).get();
  }

  private async stopFake(): Promise<void> {
    const running = this.cores.get('fake');
    this.cores.delete('fake');
    await running?.stop();
  }

  /** Resolves when the cores have dealt with the last change of the code. */
  private async settled(): Promise<CoreState> {
    await Bun.sleep(150); // The file system reports a change a little late.
    for (const end = Date.now() + 15_000; this.touched && Date.now() < end; ) await Bun.sleep(50);
    await this.arriving;
    return this.state().core;
  }

  state(): WorldState {
    return {
      active: this.active,
      scenario: this.world.scenario,
      scenarios: Object.entries(SCENARIOS).map(([name, { title, description }]) => ({
        name,
        title,
        description,
      })),
      core: this.cores.get(this.active)?.state ?? { code: 'current', detail: null },
      fake: this.built
        ? {
            dir: this.world.dir,
            workspace: this.world.workspace,
            builtAt: this.world.builtAt,
            appearance: (SCENARIOS[this.world.scenario] as Scenario).appearance ?? null,
            harnesses: Object.fromEntries(
              HARNESSES.map((id) => [id, this.world.getHarness(id)]),
            ) as Record<HarnessId, HarnessState>,
            settings: this.world.settings,
          }
        : null,
    };
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const next = this.queue.then(job, job);
    this.queue = next.catch(() => {});
    return next;
  }

  private async use(name: WorldName, scenario?: ScenarioName): Promise<void> {
    if (name === 'fake' && scenario && (scenario !== this.world.scenario || !this.built)) {
      await this.rebuild(scenario);
    }
    await this.core(name);
    this.active = name;
  }

  private async rebuild(scenario: ScenarioName): Promise<void> {
    await this.stopFake();
    this.world.reset(scenario);
    this.built = true;
  }

  /** Tells open pages about a change; `reload` means the app must start over. */
  private notify(reload: boolean): void {
    const frame = new TextEncoder().encode(
      `data: ${JSON.stringify({ reload, state: this.state() })}\n\n`,
    );
    for (const listener of this.listeners) {
      try {
        listener.enqueue(frame);
      } catch {
        this.listeners.delete(listener);
      }
    }
  }

  private async handle(req: Request): Promise<Response> {
    const { pathname, search } = new URL(req.url);
    if (pathname.startsWith('/__world/')) {
      return this.control(req, pathname.slice('/__world/'.length)).catch((err: unknown) =>
        Response.json(
          { error: err instanceof Error ? err.message : String(err) },
          { status: err instanceof BadRequest ? 400 : 500 },
        ),
      );
    }
    try {
      const core = await this.core(this.active);
      const res = await fetch(`${core.url}${pathname}${search}`, {
        method: req.method,
        headers: req.headers,
        body: req.body,
        redirect: 'manual',
        signal: req.signal,
      });
      return new Response(res.body, { status: res.status, headers: res.headers });
    } catch (err) {
      return new Response(`Vibeness core of the ${this.active} world is unavailable: ${err}`, {
        status: 502,
      });
    }
  }

  private async control(req: Request, action: string): Promise<Response> {
    if (req.method === 'GET' && action === 'state') return Response.json(this.state());
    if (req.method === 'GET' && action === 'settled') return Response.json(await this.settled());
    if (req.method === 'GET' && action === 'events') return this.events();
    if (req.method !== 'POST') return new Response('Not found', { status: 404 });

    // Other websites can send simple cross-origin POSTs, but not JSON ones without a preflight.
    if (!req.headers.get('content-type')?.startsWith('application/json')) {
      return Response.json({ error: 'Expected application/json' }, { status: 415 });
    }
    const body = (await req.json()) as Record<string, unknown>;

    return this.enqueue(async () => {
      switch (action) {
        case 'use': {
          const { world, scenario } = body;
          if (world !== 'real' && world !== 'fake') throw new BadRequest('world must be "real" or "fake"');
          if (scenario !== undefined && !isScenarioName(scenario)) {
            throw new BadRequest(`Unknown scenario, expected one of: ${Object.keys(SCENARIOS).join(', ')}`);
          }
          await this.use(world, scenario);
          this.notify(true);
          break;
        }
        case 'restart':
          if (body.part === 'ui') this.opts.restartUi?.();
          else await this.runner(this.active).restart();
          break;
        case 'reset':
          await this.rebuild(this.world.scenario);
          if (this.active === 'fake') await this.core('fake');
          this.notify(this.active === 'fake');
          break;
        case 'harness': {
          const { id, state } = body;
          if (!HARNESSES.includes(id as HarnessId) || !HARNESS_STATES.includes(state as HarnessState)) {
            throw new BadRequest(`Expected id: ${HARNESSES.join('|')}, state: ${HARNESS_STATES.join('|')}`);
          }
          this.ensureWorld().setHarness(id as HarnessId, state as HarnessState);
          this.notify(false);
          break;
        }
        case 'settings': {
          const patch: Partial<WorldSettings> = {};
          if (typeof body.agentDelayMs === 'number') patch.agentDelayMs = Math.max(0, body.agentDelayMs);
          if (typeof body.agentStartError === 'string' || body.agentStartError === null) {
            patch.agentStartError = body.agentStartError || null;
          }
          if (typeof body.pickDirectory === 'string' || body.pickDirectory === null) {
            patch.pickDirectory = body.pickDirectory;
          }
          this.ensureWorld().updateSettings(patch);
          this.notify(false);
          break;
        }
        default:
          return new Response('Not found', { status: 404 });
      }
      return Response.json(this.state());
    });
  }

  private events(): Response {
    let self: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        self = controller;
        this.listeners.add(controller);
        controller.enqueue(new TextEncoder().encode(': connected\n\n'));
      },
      cancel: () => {
        this.listeners.delete(self);
      },
    });
    return new Response(stream, {
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
    });
  }
}

interface Activity {
  /** Titles of the chats with an agent at work. */
  chats: string[];
  commands: number;
}

function describeActivity({ chats, commands }: Activity): string | null {
  const parts = [
    chats.length === 1 ? `the agent in “${chats[0]}” is working` : chats.length > 1 ? `${chats.length} agents are working` : null,
    commands > 0 ? 'a command is running in the terminal' : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : null;
}

class BadRequest extends Error {}
