import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { lockHome } from '../platform/lock.ts';
import { AgentProcesses } from './agents.ts';
import { Door } from './door.ts';
import { PROTOCOL, type AgentCall, type CoreConfig, type ToCore, type ToProgram } from './messages.ts';

export interface ProgramOptions {
  home: string;
  /** The release the program came with. */
  release: string;
  port: number;
  /** One more than features bring, and the first. */
  agent?: { command: string; args: string[] };
  token?: string;
  /** A core that is silent for this long hangs. */
  hangsAfterMs?: number;
  log?(text: string): void;
}

interface CoreProcess {
  release: string;
  safe: boolean;
  send(message: ToCore): void;
  kill(): void;
  prepared: Promise<void>;
  live: Promise<number>;
  ended: Promise<void>;
  lastSeen: number;
  pid: number;
  over: boolean;
}

const PREPARE_WITHIN_MS = 15_000;

/**
 * The part that hardly ever changes. It holds the agents, starts a core, and puts another in its place: the next
 * one gets ready while the old one still works, and if it cannot, nothing has happened.
 */
export class Program {
  readonly token: string;
  readonly agents = new AgentProcesses();
  private readonly door = new Door();
  private readonly file: string;
  private readonly unfollow = new Map<string, () => void>();
  private core: CoreProcess | null = null;
  private busy: Promise<unknown> = Promise.resolve();
  private readonly timer: ReturnType<typeof setInterval>;
  private closed = false;
  private crashes: number[] = [];

  constructor(private readonly options: ProgramOptions) {
    this.token = options.token ?? randomBytes(24).toString('hex');
    this.file = path.join(options.home, 'release.json');
    mkdirSync(options.home, { recursive: true });
    this.timer = setInterval(() => this.checkOn(), 250);
  }

  get url(): string {
    return `http://127.0.0.1:${this.options.port}`;
  }

  get running(): { release: string; safe: boolean; pid: number } | null {
    return this.core && { release: this.core.release, safe: this.core.safe, pid: this.core.pid };
  }

  private log(text: string): void {
    this.options.log?.(text);
  }

  private releases(): { current: string; previous: string | null } {
    try {
      const known = JSON.parse(readFileSync(this.file, 'utf8')) as { current: string; previous: string | null };
      const there = (release: string | null) => release !== null && existsSync(path.join(release, 'core', 'main.js'));
      if (there(known.current)) return { ...known, previous: there(known.previous) ? known.previous : null };
    } catch {
      // The first start.
    }
    return { current: this.options.release, previous: null };
  }

  private remember(current: string, previous: string | null): void {
    writeFileSync(`${this.file}.tmp`, JSON.stringify({ current, previous }));
    renameSync(`${this.file}.tmp`, this.file);
  }

  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const next = this.busy.then(work, work);
    this.busy = next.catch(() => {});
    return next;
  }

  private unlock = () => {};

  start(): Promise<void> {
    return this.inTurn(async () => {
      this.unlock = lockHome(this.options.home);
      await this.door.listen(this.options.port);
      await this.startAny();
    });
  }

  /** As it was; without features of the user; the release before. */
  private async startAny(from: 'normal' | 'safe' = 'normal'): Promise<void> {
    const { current, previous } = this.releases();
    const ways = [
      ...(from === 'normal' ? [{ release: current, safe: false }] : []),
      { release: current, safe: true },
      ...(previous ? [{ release: previous, safe: false }, { release: previous, safe: true }] : []),
    ];
    let reason: unknown;
    for (const way of ways) {
      let core: CoreProcess | null = null;
      try {
        core = this.spawn(way.release, way.safe);
        await core.prepared;
        await this.goLive(core);
        return;
      } catch (error) {
        this.log(`${way.release}${way.safe ? ' (safe mode)' : ''} did not start: ${error}`);
        reason = error;
        core?.kill();
        await core?.ended;
      }
    }
    throw reason;
  }

  private async goLive(core: CoreProcess): Promise<void> {
    core.lastSeen = Date.now();
    core.send({ type: 'go' });
    const port = await Promise.race([core.live, this.silence(core)]);
    // From here on `crashed` looks after it.
    if (core.over) throw new Error('The core has ended');
    this.core = core;
    this.door.open(port);
  }

  /** Fails when the core stops giving signs of life, as with an endless loop in a feature. */
  private silence(core: CoreProcess): Promise<never> {
    return new Promise((_, reject) => {
      const timer = setInterval(() => {
        if (Date.now() - core.lastSeen < (this.options.hangsAfterMs ?? 5_000)) return;
        clearInterval(timer);
        reject(new Error('The core hangs'));
      }, 100);
      void Promise.allSettled([Promise.race([core.live, core.ended])]).then(() => clearInterval(timer));
    });
  }

  /** Changes the core and keeps the agents working. Resolves to whether the new one runs. */
  use(release: string): Promise<boolean> {
    return this.inTurn(async () => {
      const old = this.core;
      let next: CoreProcess | null = null;
      try {
        next = this.spawn(release, false);
        await next.prepared;
      } catch (error) {
        this.log(`${release} is not usable, nothing has changed: ${error}`);
        next?.kill();
        return false;
      }
      // From here on the journal has a single writer: the old core is gone before the new one starts.
      this.core = null;
      await this.door.shut();
      if (old) {
        old.send({ type: 'stop' });
        // It may still answer a call of a tool.
        const slow = setTimeout(() => old.kill(), 8_000);
        await old.ended;
        clearTimeout(slow);
      }
      this.letGo();
      try {
        await this.goLive(next);
      } catch (error) {
        this.log(`${release} did not start, going back: ${error}`);
        next.kill();
        await next.ended;
        this.letGo();
        await this.startAny();
        return false;
      }
      const { current, previous } = this.releases();
      this.remember(release, release === current ? previous : current);
      this.crashes = [];
      return true;
    });
  }

  private letGo(): void {
    for (const stop of this.unfollow.values()) stop();
    this.unfollow.clear();
  }

  private checkOn(): void {
    const { core } = this;
    if (!core || Date.now() - core.lastSeen < (this.options.hangsAfterMs ?? 5_000)) return;
    this.log('The core hangs and is started again');
    this.crashes.push(Date.now(), Date.now());
    core.kill();
  }

  /** The core has ended without being asked to. */
  private crashed(core: CoreProcess): void {
    if (this.closed || this.core !== core) return;
    this.core = null;
    void this.door.shut();
    this.letGo();
    this.crashes = [...this.crashes.filter((at) => Date.now() - at < 60_000), Date.now()];
    void this.inTurn(() => this.startAny(this.crashes.length > 2 ? 'safe' : 'normal')).catch((error) => this.log(`No core starts: ${error}`));
  }

  private spawn(release: string, safe: boolean): CoreProcess {
    const { version, protocol } = JSON.parse(readFileSync(path.join(release, 'release.json'), 'utf8')) as { version: string; protocol: number };
    if (!(protocol <= PROTOCOL)) throw new Error(`Version ${version} needs a newer program`);
    const config: CoreConfig = { protocol: PROTOCOL, release, version, safe, home: this.options.home, port: this.options.port, token: this.token, agent: this.options.agent };
    const prepared = Promise.withResolvers<void>();
    const live = Promise.withResolvers<number>();
    const child = Bun.spawn({
      // The program is Bun itself, also when it was compiled.
      cmd: [process.execPath, path.join(release, 'core', 'main.js')],
      env: { ...process.env, BUN_BE_BUN: '1', VIBENESS_CORE: JSON.stringify(config) },
      stdio: ['ignore', 'inherit', 'inherit'],
      ipc: (message: ToProgram) => {
        core.lastSeen = Date.now();
        if (message.type === 'prepared') prepared.resolve();
        else if (message.type === 'live') live.resolve(message.port);
        else if (message.type === 'seen') this.agents.seen(message.run, message.seq);
        else if (message.type === 'use-release') void this.use(message.folder);
        else if (message.type === 'call') void this.answer(core, message.id, message.call);
      },
    });
    const core: CoreProcess = {
      release,
      safe,
      send: (message) => {
        // It may be gone without our having heard of it. The next core reads on from the journal.
        try {
          child.send(message);
        } catch {
          // Its end is told by `ended`.
        }
      },
      kill: () => child.kill('SIGKILL'),
      prepared: prepared.promise,
      live: live.promise,
      pid: child.pid,
      over: false,
      ended: child.exited.then(() => {
        core.over = true;
        const reason = new Error('The core has ended');
        prepared.reject(reason);
        live.reject(reason);
        this.crashed(core);
      }),
      lastSeen: Date.now(),
    };
    const late = setTimeout(() => prepared.reject(new Error('It took too long to load')), PREPARE_WITHIN_MS);
    void prepared.promise.then(() => clearTimeout(late), () => clearTimeout(late));
    live.promise.catch(() => {});
    return core;
  }

  private async answer(core: CoreProcess, id: number, call: AgentCall): Promise<void> {
    try {
      let value: unknown;
      if (call.do === 'start') await this.agents.start(call.run, call.command);
      else if (call.do === 'write') await this.agents.write(call.run, call.nth, call.line);
      else if (call.do === 'resize') await this.agents.resize(call.run, call.cols, call.rows);
      else if (call.do === 'stop') await this.agents.stop(call.run);
      else if (call.do === 'keep') await this.agents.keep(call.runs);
      else if (call.do === 'list') value = await this.agents.list();
      else if (call.do === 'has') value = await this.agents.has(call.run);
      else if (call.do !== 'follow') throw new Error('This program is too old for that');
      else {
        this.unfollow.get(call.run)?.();
        this.unfollow.set(call.run, await this.agents.follow(call.run, call.after, (line) => core.send({ type: 'line', run: call.run, line })));
      }
      core.send({ type: 'result', id, value });
    } catch (error) {
      core.send({ type: 'result', id, error: error instanceof Error ? error.message : String(error) });
    }
  }

  async stop(): Promise<void> {
    this.closed = true;
    clearInterval(this.timer);
    await this.busy;
    const { core } = this;
    this.core = null;
    core?.send({ type: 'stop' });
    if (core) await Promise.race([core.ended, Bun.sleep(2_000).then(() => core.kill())]);
    this.door.close();
    await this.agents.stopAll();
    this.unlock();
  }
}
