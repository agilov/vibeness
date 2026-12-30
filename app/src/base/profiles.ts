import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cell, type Cell } from '../kernel/cell.ts';

/** What belongs together: chats, logins, and what features keep for it. It separates, it does not protect. */
export interface Profile {
  id: string;
  name: string;
  color: string;
  /** An emoji in place of the colour. */
  icon?: string;
  /** Where new chats start. */
  folder: string;
  /** The agent of new chats; without it, the first one there is. */
  agent?: string;
  /** What new chats begin with, by agent: model, effort, mode. */
  wants: Record<string, Record<string, string>>;
}

/** Something the user can set at a feature. It is declared in `feature.json`, and the window draws it. */
export interface Setting {
  id: string;
  name: string;
  about?: string;
  /** A `secret` never reaches a window, only the core half of its feature. */
  type: 'switch' | 'text' | 'number' | 'choice' | 'folder' | 'secret';
  choices?: Array<{ id: string; name: string }>;
  /** Of a number. */
  min?: number;
  max?: number;
  default?: string | boolean | number;
  /** What it is in the profiles that the user has added, if not the same. */
  added?: string | boolean | number;
  /** Each profile has a value of its own. Otherwise there is one for all. */
  per?: 'profile';
  /** Shown only while another one has this value. */
  when?: { id: string; is: string | boolean | number };
}
export type Value = string | boolean | number;
export type Settings = Record<string, Value>;

/** The profile there always is. Chats that name none belong to it. */
export const FIRST = 'default';
const COLORS = ['#8b5cf6', '#38bdf8', '#34d399', '#f59e0b', '#f472b6', '#fb7185'];
/** Where the values for all profiles are kept. */
const ALL = '*';

/** By profile, feature and name. */
type Values = Record<string, Record<string, Settings>>;
interface Kept {
  profiles: Profile[];
  settings: Values;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isValues = (value: unknown) => isRecord(value) && Object.values(value).every((of) => isRecord(of) && Object.values(of).every(isRecord));
const isKept = (value: unknown): value is Kept =>
  isRecord(value) &&
  Array.isArray(value.profiles) &&
  value.profiles.some((p) => p?.id === FIRST) &&
  value.profiles.every((p) => isRecord(p) && [p.id, p.name, p.color, p.folder].every((v) => typeof v === 'string') && /^[\w-]+$/.test(p.id as string) && isRecord(p.wants)) &&
  isValues(value.settings);

export function settingsOf({ settings = [] }: { settings?: unknown }): Setting[] {
  if (!Array.isArray(settings)) throw new Error('`settings` must be a list');
  for (const s of settings as Setting[]) {
    if (!/^\w+$/.test(s?.id ?? '') || !s.name) throw new Error('Every setting needs an `id` and a `name`');
    if (!['switch', 'text', 'number', 'choice', 'folder', 'secret'].includes(s.type)) throw new Error(`The setting ${s.id} has the unknown type ${s.type}`);
    if (s.type === 'choice' && !s.choices?.length) throw new Error(`The setting ${s.id} needs \`choices\``);
  }
  return settings;
}

const fits = ({ type, choices, min = -Infinity, max = Infinity }: Setting, value: unknown): value is Value =>
  type === 'switch' ? typeof value === 'boolean' : type === 'number' ? typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max : typeof value === 'string' && (type !== 'choice' || choices!.some((c) => c.id === value));

/** The first profile is the user at this computer. Another one begins with nothing of it. */
const usual = (s: Setting, profile: string): Value => (profile !== FIRST && fits(s, s.added) ? s.added : fits(s, s.default) ? s.default : s.type === 'switch' ? false : s.type === 'number' ? Math.min(s.max ?? Infinity, Math.max(s.min ?? -Infinity, 0)) : s.type === 'choice' ? s.choices![0]!.id : '');

/** The profiles, and what the user has set for each. What the settings mean is known only to their features. */
export class Profiles {
  readonly list: Cell<Profile[]>;
  private readonly settings: Cell<Values> = cell<Values>({});
  private readonly secrets: Cell<Values> = cell<Values>({});

  constructor(private readonly home: string, private readonly folder = '/tmp') {
    this.list = cell<Profile[]>([{ id: FIRST, name: 'Personal', color: COLORS[0]!, folder, wants: {} }]);
  }

  private at = (name: string) => path.join(this.home, 'data', name);

  /** Not before the core before is gone: until then the files are not ours. */
  open(): void {
    const kept = this.read('profiles.json', isKept);
    if (kept) {
      this.settings.set(kept.settings);
      this.list.set(kept.profiles);
    }
    this.secrets.set((this.read('secrets.json', isValues) as Values | null) ?? {});
  }

  /** Chats of a profile that is lost with a damaged file do not start: they would have the login of another one. */
  private read<T>(name: string, right: (value: unknown) => value is T): T | null;
  private read(name: string, right: (value: unknown) => boolean): unknown;
  private read(name: string, right: (value: unknown) => boolean): unknown {
    const file = this.at(name);
    if (!existsSync(file)) return null;
    try {
      const value = JSON.parse(readFileSync(file, 'utf8'));
      if (right(value)) return value;
    } catch {
      // As below.
    }
    const aside = `${file}.damaged-${Date.now()}`;
    renameSync(file, aside);
    console.error(`${name} is damaged and now in ${aside}`);
    return null;
  }

  private write(name: string, value: unknown): void {
    const file = this.at(name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2), { mode: 0o600 });
    chmodSync(`${file}.tmp`, 0o600);
    renameSync(`${file}.tmp`, file);
  }

  /** First the file, then whoever follows. */
  private save({ profiles = this.list.get(), settings = this.settings.get() }: Partial<Kept>): void {
    this.write('profiles.json', { profiles, settings });
    this.settings.set(settings);
    this.list.set(profiles);
  }

  has(id: string): boolean {
    return this.list.get().some((p) => p.id === id);
  }

  get(id: string): Profile {
    const found = this.list.get().find((p) => p.id === id);
    if (!found) throw new Error(`There is no profile ${id}`);
    return found;
  }

  /** It takes over nothing from another one: agents are signed in and set up anew. */
  add({ name, ...own }: { name: string } & Partial<Pick<Profile, 'color' | 'icon' | 'folder'>>): string {
    if (!name?.trim()) throw new Error('The profile needs a name');
    // Never one that was used before: chats of a lost profile would wake up with this login.
    const id = `p-${randomUUID().slice(0, 13)}`;
    const looks = looksOf(own);
    const profile: Profile = { id, name: name.trim(), color: COLORS[this.list.get().length % COLORS.length]!, folder: this.folder, wants: {}, ...looks };
    this.save({ profiles: [...this.list.get(), profile] });
    return id;
  }

  /** One that a device of the owner has. The same id is the same profile here and there, but only its name and looks come along. */
  join({ id, name, ...looks }: Pick<Profile, 'id' | 'name' | 'color' | 'icon'>): void {
    if (this.has(id)) return;
    if (!/^[a-z0-9][\w-]{0,63}$/i.test(id) || !name?.trim()) throw new Error('This is not a profile');
    this.save({ profiles: [...this.list.get(), { id, name: name.trim().slice(0, 100), folder: this.folder, color: COLORS[0]!, ...looksOf({ color: looks.color, icon: looks.icon }), wants: {} }] });
  }

  change(id: string, { name, agent, wants, ...own }: Partial<Omit<Profile, 'id'>>): void {
    const before = this.get(id);
    if (name !== undefined && !name.trim()) throw new Error('The profile needs a name');
    const next: Profile = {
      ...before,
      ...(name !== undefined && { name: name.trim() }),
      ...looksOf(own),
      ...(agent !== undefined && { agent }),
      ...(wants !== undefined && { wants: { ...before.wants, ...wants } }),
    };
    this.save({ profiles: this.list.get().map((p) => (p.id === id ? next : p)) });
  }

  /** What was set in it, whether or not a feature still declares it. */
  rawOf(profile: string, feature: string): Settings {
    return this.settings.get()[profile]?.[feature] ?? {};
  }

  /**
   * Its secrets are deleted, and folders that features have kept logins in. What `stays` is a login of its own, which others may use. What
   * else features have kept stays on the disk, as chats do. The id is never used again.
   */
  remove(id: string, stays: (at: string) => boolean): void {
    this.get(id);
    if (id === FIRST) throw new Error('The first profile stays: chats that name none belong to it');
    const { [id]: _, ...settings } = this.settings.get();
    const { [id]: __, ...secrets } = this.secrets.get();
    this.save({ profiles: this.list.get().filter((p) => p.id !== id), settings });
    this.write('secrets.json', secrets);
    this.secrets.set(secrets);
    const kept = this.at(path.join('profiles', id, 'private'));
    for (const name of existsSync(kept) ? readdirSync(kept) : []) if (!stays(`profiles/${id}/private/${name}`)) rmSync(path.join(kept, name), { recursive: true, force: true });
  }

  /** What holds for a feature in a profile. Secrets are among it, so it is for the core half alone. */
  valuesOf(feature: string, settings: Setting[], profile: string): Settings {
    return Object.fromEntries(
      settings.map((s) => {
        const values = (s.type === 'secret' ? this.secrets : this.settings).get();
        const value = values[s.per ? profile : ALL]?.[feature]?.[s.id];
        return [s.id, fits(s, value) ? value : usual(s, s.per ? profile : FIRST)];
      }),
    );
  }

  /** Null goes back to the usual value. */
  set(feature: string, setting: Setting, profile: string, value: unknown): void {
    if (value !== null && !fits(setting, value)) throw new Error(`${setting.name} cannot be set to that`);
    this.get(profile);
    const chosen = setting.type === 'folder' && value ? realFolder(value as string) : (value as Value | null);
    const source = setting.type === 'secret' ? this.secrets : this.settings;
    const of = setting.per ? profile : ALL;
    const { [setting.id]: _, ...rest } = source.get()[of]?.[feature] ?? {};
    const next = { ...source.get(), [of]: { ...source.get()[of], [feature]: { ...rest, ...(chosen !== null && { [setting.id]: chosen }) } } };
    if (source === this.settings) return this.save({ settings: next });
    this.write('secrets.json', next);
    this.secrets.set(next);
  }

  /** A folder for this feature in this profile alone, to keep a login in. */
  privateFolder(profile: string, feature: string): string {
    const folder = this.at(path.join('profiles', this.get(profile).id, 'private', feature));
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    return folder;
  }
}

const looksOf = ({ color, icon, folder }: Partial<Pick<Profile, 'color' | 'icon' | 'folder'>>): Partial<Profile> => {
  if (color !== undefined && !/^#[0-9a-f]{6}$/i.test(color)) throw new Error('This is not a colour');
  // One sign, which may consist of several characters.
  const [sign] = new Intl.Segmenter().segment(icon?.trim() ?? '');
  return { ...(color !== undefined && { color }), ...(icon !== undefined && { icon: sign?.segment ?? '' }), ...(folder !== undefined && { folder: realFolder(folder) }) };
};

export function realFolder(asked: string): string {
  const folder = asked.trim().replace(/^~(?=$|[\\/])/, os.homedir());
  if (!path.isAbsolute(folder) || !statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`There is no folder ${asked}`);
  return path.resolve(folder);
}
