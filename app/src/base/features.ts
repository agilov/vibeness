import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cell, type Cell } from '../kernel/cell.ts';
import type { Choices } from '../kernel/point.ts';
import { hashOf, outside, type Aliases, type Build, type Built, type FailedBuild, type Output } from '../platform/builder.ts';
import type { Client } from './clients.ts';
import { isNewer, isVersion } from '../platform/versions.ts';
import { settingsOf, type Setting } from './profiles.ts';

/** `feature.json`. A field that is not known is passed over: it may be of a later version. */
export interface Manifest {
  /** One word for those of Vibeness and what somebody keeps to themself, `owner--name` for what is shared. It stays for ever. */
  id: string;
  name: string;
  description: string;
  api: number;
  version?: string;
  /** The least version of Vibeness, for one that uses something that was not always there. */
  needs?: string;
  author?: string;
  license?: string;
  /** Where its sources are. */
  repository?: string;
  /** What it says it reaches outside of Vibeness. Nothing enforces that. */
  uses?: Uses;
  /** Words by which somebody would look for it. */
  keywords?: string[];
  /** Who gets the window half and may call the core half. The owner always does. */
  clients?: Array<Client['kind']>;
  settings?: Setting[];
}

/** What counts only for the features of Vibeness itself, and is not public. */
interface OwnManifest extends Manifest {
  /** Until the user has chosen. */
  on?: boolean;
  /** The product does not work without it. It can be replaced, not turned off. */
  required?: boolean;
  /**
   * Its core half also works on other computers. `there`: the window asks the one of the host that it is at. `both`: always the one
   * here, which may ask those of the hosts (`v.hosts.ask`).
   */
  hosts?: 'there' | 'both';
}

export interface Uses {
  /** Addresses on the internet. */
  network?: string[];
  /** Programs that it starts. */
  programs?: string[];
  /** Files outside of its own folder, in words. */
  files?: string;
}

/** What a feature says about itself, for the user to read. */
export type About = Pick<Manifest, 'version' | 'author' | 'license' | 'repository' | 'uses'>;

export type Origin = 'release' | 'user' | 'project';

/** Where a project keeps features. What is in `local` belongs to one person, and git does not see it. The first place wins. */
const PLACES = { local: '.vibeness/local/features', shared: '.vibeness/features' } as const;
export type Place = keyof typeof PLACES;
const REMOVED = '.vibeness/local/removed';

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
  /** Of the user or the project, in safe mode: it does not run, whatever `on` says. */
  paused: boolean;
  /** The version that waits for the user. Only this one can be approved. */
  offered: string | null;
  /** What runs, or nothing. */
  hash: string | null;
  ui: string | null;
  css: string | null;
  clients: Array<Client['kind']>;
  /** What can be set at the version that runs. */
  settings: Setting[];
  hosts: 'there' | 'both' | null;
  /** Of a feature of the project: its folder, as seen from there. */
  at: string | null;
  about: About;
  /** Its half in the window uses what only the features of Vibeness itself are meant to, and gets it. */
  internal: boolean;
  /** Not of Vibeness itself, and uses what is not public: it may stop working with the next version. */
  fragile: boolean;
}

interface Settings {
  on: Record<string, boolean>;
  /** The sources the user has approved, by hash. */
  approved: Record<string, string>;
  choices: Choices;
}

export interface Resolved {
  info: FeatureInfo;
  built: Built | null;
}

const API = 1;

/**
 * Every version there ever was, see docs/HUB.md. An addition does not raise it. When it has to be raised, what a feature for an
 * older one is handed (`Core.api`, and `api` in the window) is made out of the new one.
 */
export const supports = (api: unknown, current = API): boolean => Number.isInteger(api) && (api as number) >= 1 && (api as number) <= current;

/** Those of the base, whose actions and states have names of the same kind; and what Windows does not take as the name of a file. */
const TAKEN = /^(?:base|chats|agents|profiles|settings|features|folders|project|core|release|cloud|relay|hosts|devices|mcp|con|prn|aux|nul|com\d|lpt\d)$/;

/** Words of lower case letters and digits with single dashes between them; two dashes come after the owner. It is the name of a folder, too. */
export const isId = (id: string): boolean => id.length <= 80 && /^(?:[a-z0-9]+(?:-[a-z0-9]+)*--)?[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id);

function aboutOf(manifest: Manifest): About {
  const text = (value: unknown, most = 200) => (typeof value === 'string' && value !== '' ? value.slice(0, most) : undefined);
  const list = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string').slice(0, 50) : undefined);
  const { uses } = manifest;
  const about: About = {
    version: text(manifest.version, 50),
    author: text(manifest.author),
    license: text(manifest.license),
    // It becomes a link.
    repository: /^https:\/\//.test(manifest.repository ?? '') ? text(manifest.repository) : undefined,
    uses: isRecord(uses) ? { network: list(uses!.network), programs: list(uses!.programs), files: text(uses!.files) } : undefined,
  };
  return JSON.parse(JSON.stringify(about)) as About;
}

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
  /** Of this Vibeness. */
  version: string;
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

  /** What to follow for features of the project. They are made here, or nobody would notice the first one. */
  openProject(): string | null {
    const { project } = this.options;
    if (!project) return null;
    try {
      // A link in a cloned project may lead anywhere, and nothing is made there.
      const real = realpathSync(project);
      for (const place of ['.vibeness', '.vibeness/local', ...Object.values(PLACES)]) {
        const at = path.join(project, place);
        if (lstatSync(at, { throwIfNoEntry: false }) && !`${realpathSync(at)}${path.sep}`.startsWith(real + path.sep)) throw new Error(`${place} leads out of the project`);
      }
      for (const place of Object.values(PLACES)) mkdirSync(path.join(project, place), { recursive: true });
      const ignore = path.join(project, '.vibeness/local/.gitignore');
      if (!existsSync(ignore)) writeFileSync(ignore, '# Of one person. Git does not see this folder, nor this file.\n*\n');
    } catch {
      // It can only be read, or is a link. What is there works all the same.
    }
    const folder = path.join(project, '.vibeness');
    return existsSync(folder) ? folder : null;
  }

  /** Folders with features of the project, as seen from there. */
  private inProject(): Map<string, string> {
    const found = new Map<string, string>();
    for (const place of Object.values(PLACES))
      for (const id of this.idsIn(this.options.project && path.join(this.options.project, place))) if (!found.has(id)) found.set(id, `${place}/${id}`);
    return found;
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
    const { product, trustProject } = this.options;
    const user = this.idsIn(this.userFolder);
    const found = new Map<string, Resolved>();
    for (const id of product) {
      const original = await this.examine(id, 'release', this.inRelease(id), true);
      if (!user.includes(id)) {
        found.set(id, original);
        continue;
      }
      // Only what was made out of the original takes its place, and its data.
      if (!existsSync(path.join(this.userFolder, id, '.base'))) {
        found.set(id, original);
        const own = await this.examine(id, 'user', path.join(this.userFolder, id), false);
        found.set(`user:${id}`, taken(own.info, `user:${id}`));
        continue;
      }
      const copy = await this.examine(id, 'user', path.join(this.userFolder, id), false);
      const info = { ...copy.info, customized: true, required: original.info.required, on: original.info.on };
      // Until the copy can run, the original does its work.
      found.set(id, copy.built ? { ...copy, info } : { built: original.built, info: { ...original.info, ...pick(info), hash: original.info.hash } });
    }
    for (const id of user) if (!found.has(id)) found.set(id, await this.examine(id, 'user', path.join(this.userFolder, id), false));
    for (const id of this.used.keys()) if (!this.inProject().has(id)) this.used.delete(id);
    for (const [id, at] of this.inProject()) {
      const own = await this.examine(id, 'project', path.join(this.options.project!, at), trustProject);
      Object.assign(own.info, { at });
      if (found.has(id)) found.set(`project:${id}`, taken(own.info, `project:${id}`));
      else found.set(id, own);
    }
    return new Map([...found].map(([id, r]) => [id, r.info.on ? r : { built: null, info: { ...r.info, hash: null, ui: null, css: null, settings: [] } }]));
  }

  private async examine(id: string, origin: Origin, folder: string, trusted: boolean): Promise<Resolved> {
    const info: FeatureInfo = {
      id, origin, name: id, description: '', required: false, customized: false, on: false,
      needs: null, error: null, paused: this.options.safe && origin !== 'release', offered: null, hash: null, ui: null, css: null, clients: ['owner'], settings: [], hosts: null, at: null, about: {}, internal: false, fragile: false,
    };
    // Nobody else could use it there. If its feature.json cannot be read, the panel has to say so.
    if (origin === 'project' && trusted) info.clients = ['owner', 'project'];
    let built: Built | null = null;
    try {
      const text = readFileSync(path.join(folder, 'feature.json'), 'utf8');
      const manifest = JSON.parse(text) as OwnManifest;
      Object.assign(info, {
        name: manifest.name ?? id,
        description: manifest.description ?? '',
        required: origin === 'release' && manifest.required === true,
        about: aboutOf(manifest),
        ...(trusted && (origin !== 'project' || manifest.clients) && { clients: clientsOf(manifest) }),
      });
      const wants = this.settings.on[id] ?? (trusted && manifest.on !== false);
      info.on = info.required || wants;
      if (manifest.id !== id) throw new Error(`The folder is called ${id}, but the feature ${manifest.id}`);
      if (!isId(id)) throw new Error('An id is made of lower case letters and digits, with single dashes between them');
      if (origin !== 'release' && !this.options.product.includes(id) && (TAKEN.test(id) || id.startsWith('vibeness--'))) throw new Error(`The id ${id} belongs to Vibeness. Give the feature another one, and its folder the same name`);
      if (!supports(manifest.api)) throw new Error(Number.isInteger(manifest.api) && manifest.api > API ? `Made for a newer Vibeness, with version ${manifest.api} of the API; this one has ${API}` : '`api` in feature.json has to be a version of the API, such as 1');
      if (manifest.needs !== undefined && !isVersion(String(manifest.needs))) throw new Error('`needs` in feature.json has to be a version of Vibeness, such as 1.4');
      if (manifest.needs !== undefined && isNewer(String(manifest.needs), this.options.version)) throw new Error(`Needs Vibeness ${manifest.needs}; this is ${this.options.version}`);
      if (!info.paused) built = await this.build(id, origin, folder, text);
    } catch (error) {
      info.needs = 'broken';
      info.error = error instanceof Error ? error.message : String(error);
    }
    // Of the version that is offered: the user decides about that one.
    info.fragile = origin !== 'release' && Boolean(built?.internal || built?.preview);
    if (!trusted) {
      const approved = this.settings.approved[id];
      if (built && this.free.has(id)) this.approve(id, built.source);
      else if (built && approved !== built.source) {
        info.needs = approved ? 'changed' : 'new';
        info.offered = built.source;
        built = null;
      }
      if (info.paused) info.needs ??= approved ? null : 'new';
      else if (!built && approved) built = this.cached(approved);
      if (!approved && !this.free.has(id)) info.on = false;
      // Rights are approved together with the code.
      if (built) info.clients = built.clients as FeatureInfo['clients'];
    }
    if (built) Object.assign(info, { hash: built.hash, ui: built.ui ?? null, css: built.css ?? null, settings: built.settings, hosts: built.hosts ?? null, internal: built.internal?.includes('window') === true, });
    return { info, built };
  }

  private get cache(): string {
    return path.join(this.options.home, 'cache');
  }

  /** The last build of these sources. Its files may have changed since, so it cannot always be built again. */
  private cached(source: string): Built | null {
    const last = readJson<{ hash: string }>(path.join(this.cache, 'sources', `${source}.json`));
    return last && readJson<Built>(path.join(this.cache, last.hash, 'built.json'));
  }

  /** Files of the project that its tools are made of, too, by tool. */
  private readonly used = new Map<string, string[]>();
  get filesOfProject(): string[] {
    return [...new Set([...this.used.values()].flat())];
  }

  private async build(id: string, origin: Origin, folder: string, manifest: string): Promise<Built> {
    if (origin === 'release') {
      const ready = path.join(this.options.release, 'built', id);
      const known = readJson<Built>(path.join(ready, 'built.json'));
      if (known) return { ...known, dir: ready };
    }
    // Those of the release have none: what can be added to there is in the SDK, which is no part of what is approved.
    const aliases: Aliases = {
      sdk: path.join(this.options.release, 'sdk'),
      feature: (other) => [folder, path.join(this.userFolder, other)].find((f) => path.basename(f) === other && existsSync(path.join(f, 'api.ts'))) ?? null,
      // Its dev server runs all of it anyway.
      ...(origin === 'project' && this.options.trustProject && this.options.project && { project: this.options.project }),
    };
    const seen = (sources: Record<string, string>) => aliases.project && this.used.set(id, outside(sources, aliases.project));
    const output = await this.options.build(folder, aliases).catch((error: FailedBuild) => {
      seen(error.sources ?? {});
      throw error;
    });
    seen(output.sources);
    if (output.core === undefined && output.ui === undefined) throw new Error('It has neither core.ts nor ui.tsx');
    const built = writeBuilt(this.cache, output, manifest);
    mkdirSync(path.join(this.cache, 'sources'), { recursive: true });
    writeFileSync(path.join(this.cache, 'sources', `${built.source}.json`), JSON.stringify({ hash: built.hash }));
    return built;
  }

  /** The file of a half that runs or may run. The hash comes from outside. */
  builtFile(hash: string, name: 'ui.js' | 'ui.css', running: Map<string, Resolved>): string | null {
    const dir = [...running.values()].find((r) => r.built?.hash === hash)?.built?.dir;
    return dir ? path.join(dir, name) : null;
  }

  private approve(id: string, source: string): void {
    this.save({ approved: { ...this.settings.approved, [id]: source } });
  }

  // ── What the user can do ──

  async set(id: string, on: boolean): Promise<void> {
    this.save({ on: { ...this.settings.on, [id]: on } });
  }

  /** The user approves `source`, the version that the window has offered, and no other. */
  async accept(id: string, origin: Origin, source: string): Promise<void> {
    if ((await this.sourceOf(id, origin)) !== source) throw new Error('The files have changed in the meantime. Look at them again.');
    this.approve(id, source);
    this.save({ on: { ...this.settings.on, [id]: true } });
  }

  private async sourceOf(id: string, origin: Origin): Promise<string> {
    const at = this.inProject().get(id);
    if (origin === 'project' && !at) throw new Error(`There is no feature ${id} in the project`);
    const folder = origin === 'project' ? path.join(this.options.project!, at!) : path.join(this.userFolder, id);
    return (await this.build(id, origin, folder, readFileSync(path.join(folder, 'feature.json'), 'utf8'))).source;
  }

  setFree(id: string, free: boolean): void {
    if (free) this.free.add(id);
    else this.free.delete(id);
  }

  async customize(id: string): Promise<string> {
    const copy = path.join(this.userFolder, id);
    if (existsSync(path.join(copy, '.base'))) return copy;
    if (existsSync(copy)) throw new Error(`There is another feature in ${copy}. Move it away first`);
    cpSync(this.inRelease(id), copy, { recursive: true });
    // For an agent that later merges what the original has become.
    cpSync(this.inRelease(id), path.join(copy, '.base'), { recursive: true });
    await this.accept(id, 'user', await this.sourceOf(id, 'user'));
    return copy;
  }

  restore(id: string): void {
    const copy = path.join(this.userFolder, id);
    if (!existsSync(this.inRelease(id)) || !existsSync(path.join(copy, '.base'))) return;
    const kept = path.join(this.options.home, 'removed', `${id}-${Date.now()}`);
    mkdirSync(path.dirname(kept), { recursive: true });
    renameSync(copy, kept);
    const { [id]: _, ...approved } = this.settings.approved;
    this.save({ approved });
  }

  // ── Features of the project ──

  /** Ids come from a page, so only what was found counts, and nothing leads elsewhere. */
  private own(id: string): string {
    const at = this.inProject().get(String(id)) ?? this.inProject().get(String(id).replace(/^project:/, ''));
    if (!at || lstatSync(path.join(this.options.project!, at)).isSymbolicLink()) throw new Error('There is no such feature in the project');
    return at;
  }

  private moveInProject(from: string, to: string): void {
    const [source, target] = [from, to].map((at) => path.join(this.options.project!, at)) as [string, string];
    if (existsSync(target)) throw new Error(`${to} is there already`);
    mkdirSync(path.dirname(target), { recursive: true });
    renameSync(source, target);
  }

  place(id: string, place: Place): void {
    const at = this.own(id);
    if (!Object.hasOwn(PLACES, place)) throw new Error('There is no such place');
    const to = `${PLACES[place]}/${path.basename(at)}`;
    if (to !== at) this.moveInProject(at, to);
  }

  /** Returns the name under which it can be brought back. */
  putAside(id: string): string {
    const at = this.own(id);
    const place = at.startsWith(PLACES.local) ? 'local' : 'shared';
    const name = `${Date.now()}.${place}.${path.basename(at)}`;
    this.moveInProject(at, `${REMOVED}/${name}`);
    return name;
  }

  bringBack(name: string): void {
    const [, place, id] = /^\d+\.(local|shared)\.([\w-]+)$/.exec(String(name)) ?? [];
    if (!id || !existsSync(path.join(this.options.project ?? '', REMOVED, name))) throw new Error('This feature cannot be brought back');
    this.moveInProject(`${REMOVED}/${name}`, `${PLACES[place as Place]}/${id}`);
  }

  choose(choices: Choices): void {
    this.save({ choices: { order: { ...this.settings.choices.order, ...choices.order }, pick: { ...this.settings.choices.pick, ...choices.pick } } });
  }
}

/** It would never run, and nobody would know why. */
const taken = (info: FeatureInfo, id: string): Resolved => ({
  built: null,
  info: { ...info, id, on: true, needs: 'broken', offered: null, error: `There is a feature ${info.id} already. Give this one another id, and its folder the same name`, hash: null, ui: null, css: null },
});

/** What the page of features says about a copy, while the original still runs. */
const pick = ({ origin, customized, on, needs, error, paused, offered }: FeatureInfo) => ({ origin, customized, on, needs, error, paused, offered });

const clientsOf = ({ clients = [] }: Manifest): FeatureInfo['clients'] => [...new Set(['owner' as const, ...clients])];

const hostsOf = ({ hosts }: OwnManifest): FeatureInfo['hosts'] => (hosts === 'there' || hosts === 'both' ? hosts : null);

/** The manifest is part of what is approved. `as`: a folder with a name of its own, for a release. */
export function writeBuilt(folder: string, { core, ui, css, sources, doors }: Output, manifest: string, as?: string): Built {
  const all = { ...sources, 'feature.json': hashOf(manifest) };
  const source = hashOf(...Object.entries(all).sort(([a], [b]) => (a < b ? -1 : 1)).flat());
  const hash = hashOf(source, core, ui, css);
  const dir = path.join(folder, as ?? hash);
  const internal: NonNullable<Built['internal']> = [...(doors.includes('@vibeness/sdk/internal') ? ['core' as const] : []), ...(doors.some((d) => d !== '@vibeness/sdk/internal' && d.endsWith('/internal')) ? ['window' as const] : [])];
  const built: Built = {
    hash,
    source,
    dir,
    clients: clientsOf(JSON.parse(manifest) as Manifest),
    settings: settingsOf(JSON.parse(manifest)),
    hosts: hostsOf(JSON.parse(manifest) as OwnManifest),
    ...(internal.length > 0 && { internal }),
    ...(doors.some((d) => d.endsWith('/preview')) && { preview: true }),
    ...(core !== undefined && { core: 'core.mjs' }),
    ...(ui !== undefined && { ui: 'ui.js' }),
    ...(css !== undefined && { css: 'ui.css' }),
  };
  if (!as && readJson(path.join(dir, 'built.json'))) return built;
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  if (core !== undefined) writeFileSync(path.join(dir, 'core.mjs'), core);
  if (ui !== undefined) writeFileSync(path.join(dir, 'ui.js'), ui);
  if (css !== undefined) writeFileSync(path.join(dir, 'ui.css'), css);
  // Last: a folder without it is not finished.
  writeFileSync(path.join(dir, 'built.json'), JSON.stringify(as ? { ...built, dir: undefined } : built));
  return built;
}
