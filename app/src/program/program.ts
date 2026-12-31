import { randomBytes, randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { lockHome } from '../platform/lock.ts';
import { newOne, prepare, replace, tidy as tidyApplication, waiting, type Application } from './application.ts';
import { AgentProcesses } from './agents.ts';
import { Door } from './door.ts';
import { PROTOCOL, type AgentCall, type CoreConfig, type Known, type Offer, type Releases, type Serve, type ToCore, type ToProgram } from './messages.ts';
import { aboutOf, checkFolder, clean, folderOf, install, isNewer, readHead, sealedOf, sizeOf, unfit, type Manifest, type Trust } from './releases.ts';

export interface ProgramOptions {
  home: string;
  /** The release the program came with. */
  release: string;
  port: number;
  /** One more than features bring, and the first. */
  agent?: { command: string; args: string[]; careful?: { mode: string } };
  /** Without a window. */
  serve?: Serve;
  token?: string;
  /** The public key of whoever makes releases. Without it, only the release that the program came with runs. */
  key?: string;
  /** Where new releases are. Without it, the user has to say so. */
  updates?: string;
  /** What this program is a part of, when it can be replaced. */
  application?: Application;
  /** Has the application quit, which ends this program, and open again. */
  restart?(): void;
  /** For development: releases that nobody has signed run, too. */
  unsigned?: boolean;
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

/** What is kept in `release.json` of the home, by folder. */
interface Kept extends Pick<Releases, 'passed'> {
  current: string;
  previous: string | null;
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
  /** As it is once the core that starts now has started. */
  private kept: Kept;
  private readonly trust: Trust;

  constructor(private readonly options: ProgramOptions) {
    this.token = options.token ?? randomBytes(24).toString('hex');
    this.file = path.join(options.home, 'release.json');
    mkdirSync(options.home, { recursive: true });
    this.trust = { key: options.key ?? '', unsigned: options.unsigned };
    this.kept = this.read();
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

  /**
   * Which release to start with. The one that the program came with takes the place of an older one, so that a newer
   * application is never held back by what an old one has fetched, unless the user has gone back from it or it did not start.
   */
  private read(): Kept {
    const { release: own, home, unsigned } = this.options;
    let known: Partial<Kept> = {};
    try {
      known = JSON.parse(readFileSync(this.file, 'utf8')) as Partial<Kept>;
    } catch {
      // The first start.
    }
    const passed = known.passed ?? {};
    // Another copy of the application may have been here before, with a release that is not ours.
    const there = (release: string | null | undefined): release is string =>
      typeof release === 'string' && (release === own || unsigned === true || path.dirname(release) === path.join(home, 'releases')) && existsSync(path.join(release, 'core', 'main.js'));
    const previous = there(known.previous) ? known.previous : null;
    if (!there(known.current)) return { current: own, previous: previous === own ? null : previous, passed };
    const version = versionOf(own);
    if (isNewer(version, versionOf(known.current)) && !(version in passed)) return { current: own, previous: known.current, passed };
    return { current: known.current, previous, passed };
  }

  private remember(kept: Kept): void {
    this.kept = kept;
    writeFileSync(`${this.file}.tmp`, JSON.stringify({ ...kept, passed: Object.keys(kept.passed).length > 0 ? kept.passed : undefined }));
    renameSync(`${this.file}.tmp`, this.file);
  }

  /** What is neither used nor waits to be used goes. */
  private tidy(): void {
    const { current, previous, passed } = this.kept;
    const waits = (folder: string) => isNewer(path.basename(folder), versionOf(current)) && !(path.basename(folder) in passed);
    try {
      clean(this.options.home, (folder) => folder === current || folder === previous || waits(folder));
    } catch (error) {
      this.log(`Old releases cannot be removed: ${error}`);
    }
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
      try {
        tidyApplication(this.options.application, this.options.home, versionOf(this.options.release));
      } catch (error) {
        this.log(`The application before cannot be removed: ${error}`);
      }
      await this.door.listen(this.options.port);
      await this.startAny();
    });
  }

  /** As it was; without features of the user; another release. `other`: this one has failed too often. */
  private async startAny(from: 'normal' | 'safe' | 'other' = 'normal'): Promise<void> {
    const kept = this.read();
    const { current, previous, passed } = kept;
    const failed = (release: string) => Boolean(passed[versionOf(release)]);
    const others = [...new Set([previous, this.options.release])].filter((r): r is string => r !== null && r !== current);
    const good = others.filter((r) => !failed(r));
    const both = (release: string) => [{ release, safe: false }, { release, safe: true }];
    const ways = [
      ...(from === 'normal' ? [{ release: current, safe: false }] : []),
      ...(from !== 'other' || good.length === 0 ? [{ release: current, safe: true }] : []),
      ...[...good, ...(from === 'other' ? [] : others.filter(failed))].flatMap(both),
    ];
    let reason: unknown = from === 'other' ? new Error('It has crashed again and again') : undefined;
    let ofCurrent = reason;
    for (const way of ways) {
      let core: CoreProcess | null = null;
      // One that does not even start in safe mode is not tried again by itself.
      const next = way.release === current ? kept : { current: way.release, previous: null, passed: { ...passed, [versionOf(current)]: messageOf(ofCurrent) } };
      this.kept = next;
      try {
        core = this.spawn(way.release, way.safe);
        await core.prepared;
        await this.goLive(core);
      } catch (error) {
        this.log(`${way.release}${way.safe ? ' (safe mode)' : ''} did not start: ${error}`);
        reason = error;
        if (way.release === current) ofCurrent = error;
        core?.kill();
        await core?.ended;
        continue;
      }
      if (way.release !== current) this.crashes = [];
      this.remember(next);
      this.tidy();
      return;
    }
    this.kept = kept;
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
    return this.change(release).then(
      () => true,
      (error) => {
        this.log(`${release} is not used: ${error}`);
        return false;
      },
    );
  }

  private change(release: string): Promise<void> {
    return this.inTurn(async () => {
      const old = this.core;
      const { kept } = this;
      const { current } = kept;
      /** So that nobody offers it as if nothing had happened. */
      const failed = (error: unknown) => release !== current && this.remember({ ...kept, passed: { ...kept.passed, [versionOf(release)]: messageOf(error) } });
      const next = this.spawn(release, false);
      try {
        await next.prepared;
      } catch (error) {
        next.kill();
        failed(error);
        throw error;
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
      const { [versionOf(release)]: _, ...passed } = kept.passed;
      if (isNewer(versionOf(current), versionOf(release))) passed[versionOf(current)] = '';
      this.kept = { current: release, previous: release === current ? kept.previous : current, passed };
      try {
        await this.goLive(next);
      } catch (error) {
        next.kill();
        await next.ended;
        this.letGo();
        this.kept = kept;
        failed(error);
        await this.startAny();
        throw error;
      }
      this.remember(this.kept);
      this.tidy();
      this.crashes = [];
    });
  }

  // ── Releases ──

  private known(folder: string): Known {
    const { version, notes }: Partial<Manifest> = sealedOf(folder) ?? {};
    return { version: version ?? versionOf(folder), notes: notes ?? null };
  }

  /** The folder of a version that is on this computer, or null. */
  private folderOf(version: string): string | null {
    const { release: own, home } = this.options;
    const all = [this.kept.current, this.kept.previous, ...(/^\w[\w.+-]*$/.test(version) ? [folderOf(home, version)] : []), own];
    return all.find((folder) => folder !== null && versionOf(folder) === version) ?? null;
  }

  get releases(): Releases {
    const { current, previous, passed } = this.kept;
    return { current: this.known(current), previous: previous === null ? null : this.known(previous), passed, server: this.options.updates };
  }

  look(head: string): Offer {
    const manifest = readHead(head, this.trust);
    const { version, notes = null, link = null } = manifest;
    return { version, notes, link, newer: isNewer(version, versionOf(this.kept.current)), installed: this.folderOf(version) !== null, unfit: unfit(manifest), size: sizeOf(manifest), application: this.applicationOf(manifest) };
  }

  private applicationOf(manifest: Manifest): Offer['application'] {
    const { application: own, home, restart } = this.options;
    const offer = restart && newOne(manifest, own);
    if (!offer) return undefined;
    const note = waiting(home);
    const ready = note?.id === offer.id && note.version === manifest.version;
    return { file: offer.file, size: offer.size, needed: unfit(manifest) !== null, ready, error: ready ? note.error : undefined };
  }

  private installApplication(head: string, file: Buffer): Promise<void> {
    return this.inTurn(async () => {
      const manifest = readHead(head, this.trust);
      if (!isNewer(manifest.version, versionOf(this.kept.current))) throw new Error(`Version ${manifest.version} is not newer than the one that runs`);
      await prepare(file, manifest, this.options.application, this.options.home, unfit(manifest) !== null);
    });
  }

  private restart(): void {
    const note = waiting(this.options.home);
    if (!note || !this.options.restart) throw new Error('No new application is here');
    // The user wants it, whatever has been before.
    const { [note.version]: _, ...passed } = this.kept.passed;
    this.remember({ ...this.kept, passed });
    this.options.restart();
  }

  /** When everything has ended: the new application takes its place, unless the user has not changed to its version. */
  private replaceApplication(): void {
    const { application, home, release: own } = this.options;
    const note = waiting(home);
    if (!application || !note) return;
    const current = versionOf(this.kept.current);
    if (note.version !== current && !(note.needed && isNewer(note.version, current))) return;
    try {
      // The release in the application goes with it, and the user may want to go back to it.
      const stay = (release: string | null) => {
        if (release !== own) return release;
        const folder = folderOf(home, versionOf(own));
        const next = path.join(path.dirname(folder), `.new-${randomUUID()}`);
        cpSync(own, next, { recursive: true });
        rmSync(folder, { recursive: true, force: true });
        renameSync(next, folder);
        return folder;
      };
      this.remember({ ...this.kept, current: stay(this.kept.current)!, previous: stay(this.kept.previous) });
      replace(application, home);
    } catch (error) {
      this.log(`The new application does not take its place: ${error}`);
    }
  }

  /** From the file of a release. Older ones are refused: only the user goes back, to one that was here. */
  install(file: Buffer): Promise<string> {
    return this.inTurn(async () => install(file, this.options.home, this.trust, versionOf(this.kept.current)).version);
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
    // By the time it is its turn, a change that was going on may have brought another one.
    void this.inTurn(async () => {
      if (this.core === null && !this.closed) await this.startAny(this.crashes.length > 5 ? 'other' : this.crashes.length > 2 ? 'safe' : 'normal');
    }).catch((error) => this.log(`No core starts: ${error}`));
  }

  private spawn(release: string, safe: boolean): CoreProcess {
    const about = release === this.options.release ? aboutOf(release) : checkFolder(release, this.trust);
    const { version } = about;
    const reason = unfit(about);
    if (reason) throw new Error(reason);
    const config: CoreConfig = { protocol: PROTOCOL, release, version, safe, home: this.options.home, port: this.options.port, token: this.token, agent: this.options.agent, serve: this.options.serve };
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
      else if (call.do === 'releases') value = this.releases;
      else if (call.do === 'look') value = this.look(call.head);
      else if (call.do === 'install') value = await this.install(readFileSync(call.file));
      else if (call.do === 'install-application') await this.installApplication(call.head, readFileSync(call.file));
      else if (call.do === 'restart') this.restart();
      else if (call.do === 'use') {
        const folder = this.folderOf(call.version);
        if (!folder) throw new Error(`Version ${call.version} is not on this computer`);
        await this.change(folder);
      }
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
    this.replaceApplication();
    this.unlock();
  }
}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Empty when nobody can say. */
function versionOf(release: string): string {
  try {
    return aboutOf(release).version;
  } catch {
    return '';
  }
}
