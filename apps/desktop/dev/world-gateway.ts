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
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

export type WorldName = 'real' | 'fake';

const HARNESSES: HarnessId[] = ['claude', 'codex', 'agy'];
const HARNESS_STATES: HarnessState[] = ['ready', 'signed-out', 'missing'];

export interface WorldState {
  active: WorldName;
  scenario: ScenarioName;
  scenarios: Array<{ name: string; title: string; description: string }>;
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
 * touches real data.
 *
 * Web DevTools is served by Vite and does not go through here. It keeps its real agent session
 * while the app underneath is switched.
 */
export class WorldGateway {
  private active: WorldName;
  private readonly world: World;
  private built = false;
  private cores = new Map<WorldName, Promise<RunningCore>>();
  private listeners = new Set<ReadableStreamDefaultController<Uint8Array>>();
  /** World changes run one at a time. */
  private queue: Promise<unknown> = Promise.resolve();
  private server: ReturnType<typeof Bun.serve> | null = null;

  constructor(opts: { active?: WorldName; scenario?: ScenarioName } = {}) {
    this.active = opts.active ?? 'real';
    const id = createHash('sha256').update(REPO_ROOT).digest('hex').slice(0, 8);
    const dir = process.env.VIBENESS_FAKE_WORLD_DIR || path.join(os.tmpdir(), 'vibeness-worlds', `dev-${id}`);
    this.world = new World(dir, opts.scenario ?? 'ready');
  }

  listen(port: number): number {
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
    const cores = await Promise.allSettled(this.cores.values());
    await Promise.all(cores.map((c) => (c.status === 'fulfilled' ? c.value.stop() : undefined)));
  }

  private ensureWorld(): World {
    if (!this.built) {
      this.world.reset();
      this.built = true;
    }
    return this.world;
  }

  private core(name: WorldName): Promise<RunningCore> {
    const running = this.cores.get(name);
    if (running) return running;
    const onOutput = (text: string) => process.stdout.write(`[${name}] ${text}`);
    const starting =
      name === 'fake'
        ? startWorldCore(this.ensureWorld(), { watch: true, onOutput })
        : startCore({ env: process.env, cwd: DESKTOP_ROOT, watch: true, onOutput });
    this.cores.set(name, starting);
    // A failed start must not stick; the next request tries again.
    starting.catch(() => this.cores.delete(name));
    return starting;
  }

  private async stopFake(): Promise<void> {
    const running = this.cores.get('fake');
    this.cores.delete('fake');
    await running?.then((core) => core.stop(), () => {});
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

class BadRequest extends Error {}
