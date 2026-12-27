import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cell, type Cell } from '../kernel/cell.ts';
import type { Choices } from '../kernel/point.ts';
import type { Aliases, Build, Built } from '../platform/builder.ts';
import type { Client } from './clients.ts';

export interface Manifest {
  id: string;
  name: string;
  description: string;
  api: number;
  /** Until the user has chosen. */
  on?: boolean;
  /** The product does not work without it. It can be replaced, not turned off. */
  required?: boolean;
  /** Who gets the window half and may call the core half. The owner always does. */
  clients?: Array<Client['kind']>;
}

export type Origin = 'release' | 'user' | 'project';

export interface FeatureInfo {
  id: string;
  name: string;
  description: string;
  origin: Origin;
  required: boolean;
  /** The user has a copy of this feature of the release. */
  customized: boolean;
  /** What the user wants. */
  on: boolean;
  /**
   * What there is to do. `new`: never approved. `changed`: runs as it was approved, the files are newer.
   * `broken`: does not build.
   */
  needs: null | 'new' | 'changed' | 'broken';
  error: string | null;
  /** What runs, or nothing. */
  hash: string | null;
  ui: string | null;
  css: string | null;
  clients: Array<Client['kind']>;
}

interface Settings {
  on: Record<string, boolean>;
  approved: Record<string, string>;
  choices: Choices;
}

export interface Resolved {
  info: FeatureInfo;
  built: Built | null;
}

const API = 1;

const hashOf = (...parts: Array<string | undefined>) => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(`${part?.length ?? -1}:${part ?? ''}`);
  return hash.digest('hex').slice(0, 16);
};

/** Null when there is none, and also when it is damaged. */
function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

const isRecord = (value: unknown, of?: string): boolean =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && (!of || Object.values(value).every((v) => typeof v === of));

function isSettings(value: any): value is Partial<Settings> {
  if (!isRecord(value)) return false;
  const { on = {}, approved = {}, choices = {} } = value;
  if (!isRecord(on, 'boolean') || !isRecord(approved, 'string') || !isRecord(choices)) return false;
  return isRecord(choices.pick ?? {}, 'string') && isRecord(choices.order ?? {}) && Object.values(choices.order ?? {}).every(Array.isArray);
}

export interface FeaturesOptions {
  release: string;
  home: string;
  /** Ids of the release that make up this product. */
  product: string[];
  /** A project with features of its own. */
  project: string | null;
  /** Features of the project run without a question: its dev server runs the code of the project anyway. */
  trustProject: boolean;
  build: Build;
  safe: boolean;
}

/** Which features there are, which of them should run, and as what. */
export class Features {
  private readonly file: string;
  private settings: Settings;
  /** Follow every change without asking, until Vibeness is closed. */
  private readonly free = new Set<string>();
  readonly choices: Cell<Choices>;

  constructor(private readonly options: FeaturesOptions) {
    this.file = path.join(options.home, 'features.json');
    this.settings = this.readSettings();
    this.choices = cell(this.settings.choices);
    mkdirSync(this.userFolder, { recursive: true });
  }

  /** Damaged settings count as none. */
  private readSettings(): Settings {
    const kept = readJson<Settings>(this.file);
    return { on: {}, approved: {}, choices: {}, ...(isSettings(kept) ? kept : {}) };
  }

  /**
   * Reads again what the core before may have changed, and says whether it has. Only now are damaged settings put
   * aside: until then the file is not ours.
   */
  reread(): boolean {
    if (existsSync(this.file) && !isSettings(readJson(this.file))) {
      const aside = `${this.file}.damaged-${Date.now()}`;
      renameSync(this.file, aside);
      console.error(`The settings of the features are damaged and now in ${aside}`);
    }
    const now = this.readSettings();
    if (JSON.stringify(now) === JSON.stringify(this.settings)) return false;
    this.settings = now;
    this.choices.set(now.choices);
    return true;
  }

  get userFolder(): string {
    return path.join(this.options.home, 'user-features');
  }

  get projectFolder(): string | null {
    return this.options.project && path.join(this.options.project, '.vibeness', 'features');
  }

  private save(change: Partial<Settings>): void {
    this.settings = { ...this.settings, ...change };
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.settings, null, 2));
    renameSync(`${this.file}.tmp`, this.file);
    this.choices.set(this.settings.choices);
  }

  private inRelease = (id: string) => path.join(this.options.release, 'features', id);

  private idsIn(folder: string | null): string[] {
    if (!folder || !existsSync(folder)) return [];
    return readdirSync(folder).filter((id) => /^[\w-]+$/.test(id) && existsSync(path.join(folder, id, 'feature.json'))).sort();
  }

  /** A mistake in one feature must not hide the others, so nothing here throws. */
  async resolve(): Promise<Map<string, Resolved>> {
    const { product, safe, trustProject } = this.options;
    const user = safe ? [] : this.idsIn(this.userFolder);
    const project = safe ? [] : this.idsIn(this.projectFolder);
    const found = new Map<string, Resolved>();
    for (const id of product) {
      const original = await this.examine(id, 'release', this.inRelease(id), true);
      if (!user.includes(id)) {
        found.set(id, original);
        continue;
      }
      const copy = await this.examine(id, 'user', path.join(this.userFolder, id), false);
      const info = { ...copy.info, customized: true, required: original.info.required, on: original.info.on };
      // Until the copy can run, the original does its work.
      found.set(id, copy.built ? { ...copy, info } : { built: original.built, info: { ...original.info, ...pick(info), hash: original.info.hash } });
    }
    for (const id of user) if (!found.has(id)) found.set(id, await this.examine(id, 'user', path.join(this.userFolder, id), false));
    for (const id of project)
      if (!found.has(id)) found.set(id, await this.examine(id, 'project', path.join(this.projectFolder!, id), trustProject));
    return new Map([...found].map(([id, r]) => [id, r.info.on ? r : { built: null, info: { ...r.info, hash: null, ui: null, css: null } }]));
  }

  private async examine(id: string, origin: Origin, folder: string, trusted: boolean): Promise<Resolved> {
    const info: FeatureInfo = {
      id, origin, name: id, description: '', required: false, customized: false, on: false,
      needs: null, error: null, hash: null, ui: null, css: null, clients: ['owner'],
    };
    let built: Built | null = null;
    try {
      const manifest = JSON.parse(readFileSync(path.join(folder, 'feature.json'), 'utf8')) as Manifest;
      Object.assign(info, {
        name: manifest.name ?? id,
        description: manifest.description ?? '',
        required: origin === 'release' && manifest.required === true,
        clients: [...new Set(['owner', ...(manifest.clients ?? [])])],
      });
      const wants = this.settings.on[id] ?? (trusted && manifest.on !== false);
      info.on = info.required || wants;
      if (manifest.id !== id) throw new Error(`The folder is called ${id}, but the feature ${manifest.id}`);
      if (manifest.api !== API) throw new Error(`Made for version ${manifest.api} of the API; this is ${API}`);
      built = await this.build(id, origin, folder);
    } catch (error) {
      info.needs = 'broken';
      info.error = error instanceof Error ? error.message : String(error);
    }
    if (!trusted) {
      const approved = this.settings.approved[id];
      if (built && this.free.has(id)) this.approve(id, built.hash);
      else if (built && approved !== built.hash) {
        info.needs = approved ? 'changed' : 'new';
        built = null;
      }
      if (!built && approved) built = this.cached(approved);
      if (!approved && !this.free.has(id)) info.on = false;
    }
    if (built) Object.assign(info, { hash: built.hash, ui: built.ui ?? null, css: built.css ?? null });
    return { info, built };
  }

  private cached(hash: string): Built | null {
    const dir = path.join(this.options.home, 'cache', hash);
    return readJson<Built>(path.join(dir, 'built.json'));
  }

  private async build(id: string, origin: Origin, folder: string): Promise<Built> {
    if (origin === 'release') {
      const ready = path.join(this.options.release, 'built', id);
      const known = readJson<Built>(path.join(ready, 'built.json'));
      if (known) return { ...known, dir: ready };
    }
    const sdk = path.join(this.options.release, 'sdk');
    const aliases: Aliases = {
      sdk: { core: `${sdk}/core.js`, window: `${sdk}/window.js` },
      feature: (other) =>
        [folder, this.inRelease(other), path.join(this.userFolder, other)].find(
          (f) => path.basename(f) === other && existsSync(path.join(f, 'api.ts')),
        ) ?? null,
    };
    const { core, ui, css } = await this.options.build(folder, aliases);
    if (core === undefined && ui === undefined) throw new Error('It has neither core.ts nor ui.tsx');
    return writeBuilt(path.join(this.options.home, 'cache'), { core, ui, css });
  }

  /** The file of a half that runs or may run. The hash comes from outside. */
  builtFile(hash: string, name: 'ui.js' | 'ui.css', running: Map<string, Resolved>): string | null {
    const dir = [...running.values()].find((r) => r.built?.hash === hash)?.built?.dir;
    return dir ? path.join(dir, name) : null;
  }

  private approve(id: string, hash: string): void {
    this.save({ approved: { ...this.settings.approved, [id]: hash } });
  }

  // ── What the user can do ──

  async set(id: string, on: boolean): Promise<void> {
    this.save({ on: { ...this.settings.on, [id]: on } });
  }

  /** The user has looked at the files as they are now. */
  async accept(id: string, origin: Origin): Promise<void> {
    const folder = origin === 'project' ? path.join(this.projectFolder!, id) : path.join(this.userFolder, id);
    const built = await this.build(id, origin, folder);
    this.approve(id, built.hash);
    this.save({ on: { ...this.settings.on, [id]: true } });
  }

  setFree(id: string, free: boolean): void {
    if (free) this.free.add(id);
    else this.free.delete(id);
  }

  async customize(id: string): Promise<string> {
    const copy = path.join(this.userFolder, id);
    if (existsSync(copy)) return copy;
    cpSync(this.inRelease(id), copy, { recursive: true });
    // For an agent that later merges what the original has become.
    cpSync(this.inRelease(id), path.join(copy, '.base'), { recursive: true });
    await this.accept(id, 'user');
    return copy;
  }

  restore(id: string): void {
    const copy = path.join(this.userFolder, id);
    if (!existsSync(this.inRelease(id)) || !existsSync(copy)) return;
    const kept = path.join(this.options.home, 'removed', `${id}-${Date.now()}`);
    mkdirSync(path.dirname(kept), { recursive: true });
    renameSync(copy, kept);
    const { [id]: _, ...approved } = this.settings.approved;
    this.save({ approved });
  }

  choose(choices: Choices): void {
    this.save({ choices: { order: { ...this.settings.choices.order, ...choices.order }, pick: { ...this.settings.choices.pick, ...choices.pick } } });
  }
}

/** What the page of features says about a copy, while the original still runs. */
const pick = ({ origin, customized, on, needs, error }: FeatureInfo) => ({ origin, customized, on, needs, error });

export function writeBuilt(folder: string, { core, ui, css }: { core?: string; ui?: string; css?: string }, as?: string): Built {
  const hash = hashOf(core, ui, css);
  const dir = path.join(folder, as ?? hash);
  const built: Built = { hash, dir, ...(core !== undefined && { core: 'core.mjs' }), ...(ui !== undefined && { ui: 'ui.js' }), ...(css !== undefined && { css: 'ui.css' }) };
  if (!as && readJson(path.join(dir, 'built.json'))) return built;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  if (core !== undefined) writeFileSync(path.join(dir, 'core.mjs'), core);
  if (ui !== undefined) writeFileSync(path.join(dir, 'ui.js'), ui);
  if (css !== undefined) writeFileSync(path.join(dir, 'ui.css'), css);
  // Last: a folder without it is not finished.
  writeFileSync(path.join(dir, 'built.json'), JSON.stringify(built));
  return built;
}
