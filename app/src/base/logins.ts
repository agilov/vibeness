import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cell, type Cell } from '../kernel/cell.ts';
import { FIRST, realFolder, type Profile, type Settings } from './profiles.ts';

/** An agent and an account, at this computer. It belongs to no profile: profiles point at it, see docs/ENTITIES.md. */
export interface Login {
  id: string;
  /** The feature of its agent. */
  feature: string;
  name: string;
  /** That of this computer, one in a folder that Vibeness keeps, or one in a folder of the user. */
  kind: 'computer' | 'own' | 'folder';
  /** `own`: below `data`. `folder`: the whole path, or nothing if the user has not chosen it yet. */
  at: string;
}

/** Which logins of an agent a profile has. */
export interface Uses {
  /** For whatever begins now. */
  main: string;
  all: string[];
  /** For chats from before there were logins: they do not say which they have. */
  before: string;
}

interface Kept {
  logins: Login[];
  /** By profile and feature. */
  uses: Record<string, Record<string, Uses>>;
  /** Chats may still name them. A name that is neither here nor there is a doubt, and nothing starts with it. */
  removed: string[];
}

const NONE: Kept = { logins: [], uses: {}, removed: [] };
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isTexts = (value: unknown): value is string[] => Array.isArray(value) && value.every((v) => typeof v === 'string');
/** Below `data`, and nowhere else: such a folder is deleted with its login. */
const isOwn = (at: string) => /^(logins\/[\w-]+|profiles\/[\w-]+\/private\/[\w-]+)$/.test(at);
const isLogin = (value: unknown): value is Login =>
  isRecord(value) && [value.id, value.feature, value.name, value.at].every((v) => typeof v === 'string') && (value.kind === 'computer' || (value.kind === 'own' && isOwn(value.at as string)) || value.kind === 'folder');
const isKept = (value: unknown): value is Kept => {
  if (!isRecord(value) || !Array.isArray(value.logins) || !value.logins.every(isLogin) || !isRecord(value.uses) || !isTexts(value.removed)) return false;
  const ids = new Set(value.logins.map((l) => l.id));
  return Object.values(value.uses).every((of) => isRecord(of) && Object.values(of).every((u) => isRecord(u) && isTexts(u.all) && u.all.every((id) => ids.has(id)) && u.all.includes(u.main as string) && typeof u.before === 'string'));
};
/** Where the login is that has come with a profile. */
const ownAt = (profile: string, feature: string) => `profiles/${profile}/private/${feature}`;
const nameOf = (name: unknown): string => {
  const text = String(name ?? '').trim().slice(0, 100);
  if (!text) throw new Error('The login needs a name');
  return text;
};

/** The file is one of its own: a Vibeness from before does not know it, and would lose what it does not know. */
export class Logins {
  readonly state: Cell<Kept> = cell<Kept>(NONE);
  private isOpen = false;
  private doubts: Array<{ profile: string; feature: string }> = [];
  private readonly data: string;
  private readonly file: string;

  /** `isServer`: somebody has set it up already, and profiles only come along with the desktops that work there. */
  constructor(home: string, private readonly isServer = false) {
    this.data = path.join(home, 'data');
    this.file = path.join(this.data, 'logins.json');
  }

  /** Not before the core before is gone, as with profiles. */
  open(): void {
    this.isOpen = true;
    if (!existsSync(this.file)) return;
    try {
      const kept: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
      if (isKept(kept)) return this.state.set(kept);
    } catch {
      // As below.
    }
    const aside = `${this.file}.damaged-${Date.now()}`;
    renameSync(this.file, aside);
    console.error(`logins.json is damaged and now in ${aside}`);
  }

  private save(change: Partial<Kept>): void {
    const next = { ...this.state.get(), ...change };
    mkdirSync(this.data, { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(next, null, 2), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
    this.state.set(next);
  }

  get(id: string): Login {
    const found = this.state.get().logins.find((l) => l.id === id);
    if (!found) throw new Error('This login is not there');
    return found;
  }

  /**
   * What a profile has that says nothing yet: a new one, or one from before there were logins. `was` is what was set then. The folder
   * is the one it had, so its chats go on, and a Vibeness from before finds it, too.
   */
  adopt(feature: string, { id: profile, name }: Pick<Profile, 'id' | 'name'>, was: Settings): void {
    if (!this.isOpen || this.state.get().uses[profile]?.[feature]) return;
    const { logins, uses } = this.state.get();
    const usual: Login = logins.find((l) => l.feature === feature && l.kind === 'computer') ?? { id: `computer-${feature}`, feature, name: 'This computer', kind: 'computer', at: '' };
    const isSet = ['computer', 'own', 'folder'].includes(String(was.login));
    const isOfComputer = profile === FIRST || (this.isServer && !this.hasFiles({ kind: 'own', at: ownAt(profile, feature) }));
    const kind = isSet ? (was.login as Login['kind']) : isOfComputer ? 'computer' : 'own';
    if (this.isServer && !isSet && kind === 'own') this.doubts.push({ profile, feature });
    const at = kind === 'own' ? ownAt(profile, feature) : kind === 'folder' ? String(was.path ?? '') : '';
    // Two profiles that were set to the same folder have had one login all along.
    const own = kind === 'computer' ? usual : ((at && logins.find((l) => l.feature === feature && l.kind === kind && l.at === at)) || { id: `l-${randomUUID().slice(0, 13)}`, feature, name, kind, at });
    this.save({
      logins: [...logins, ...[usual, own].filter((l, i, all) => all.indexOf(l) === i && !logins.includes(l))],
      uses: { ...uses, [profile]: { ...uses[profile], [feature]: { main: own.id, all: [own.id], before: own.id } } },
    });
  }

  /** `id`: undefined for whatever begins now, and otherwise what a chat says of itself. */
  of(profile: string, feature: string, id?: string | null): Login {
    const uses = this.state.get().uses[profile]?.[feature];
    if (!uses) throw new Error(`The profile ${profile} has no login yet`);
    const wanted = id === undefined ? uses.main : (id ?? uses.before);
    const { logins, removed } = this.state.get();
    const found = logins.find((l) => l.id === wanted && l.feature === feature);
    if (found) return found;
    // The user has removed it and was told that its chats go on with this one.
    if (removed.includes(wanted)) return this.get(uses.main);
    throw new Error('Nobody knows the login of this chat any more');
  }
  mainOf = (profile: string, feature: string): string | undefined => this.state.get().uses[profile]?.[feature]?.main;
  allOf = (profile: string, feature: string): Login[] => (this.state.get().uses[profile]?.[feature]?.all ?? []).map((id) => this.get(id));

  /** Of the login itself. It is made when it is asked for. */
  folderOf({ kind, at }: Pick<Login, 'kind' | 'at'>): string {
    if (kind !== 'own') return at;
    const folder = path.join(this.data, at);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    return folder;
  }
  /** Whether anything is in it. It is not made for that. */
  hasFiles({ kind, at }: Pick<Login, 'kind' | 'at'>): boolean {
    const folder = kind === 'own' ? path.join(this.data, at) : at;
    return existsSync(folder) && readdirSync(folder).length > 0;
  }
  /** Whether this folder below `data` is that of a login. */
  isKept = (at: string): boolean => this.state.get().logins.some((l) => l.kind === 'own' && l.at === at);

  add({ feature, name, folder }: { feature: string; name: string; folder?: string }): string {
    const id = `l-${randomUUID().slice(0, 13)}`;
    const { logins } = this.state.get();
    const at = folder === undefined ? `logins/${id}` : realFolder(folder);
    const same = logins.find((l) => l.feature === feature && l.kind === 'folder' && l.at === at);
    if (same) throw new Error(`This folder is that of the login “${same.name}” already`);
    this.save({ logins: [...logins, { id, feature, name: nameOf(name), kind: folder === undefined ? 'own' : 'folder', at }] });
    return id;
  }

  rename(id: string, name: string): void {
    const login = this.get(id);
    this.save({ logins: this.state.get().logins.map((l) => (l === login ? { ...l, name: nameOf(name) } : l)) });
  }

  /** `as`: the main one, one more, or none of this profile any more. */
  use(profile: string, id: string, as: 'main' | 'more' | null): void {
    const { feature } = this.get(id);
    const { uses } = this.state.get();
    const own = uses[profile]?.[feature];
    if (!own) throw new Error(`There is no profile ${profile}`);
    const all = as === null ? own.all.filter((one) => one !== id) : [...new Set([...own.all, id])];
    if (all.length === 0) throw new Error('This is the only login that the profile has for this agent. Give it another one first');
    const main = as === 'main' ? id : all.includes(own.main) ? own.main : all[0]!;
    this.save({ uses: { ...uses, [profile]: { ...uses[profile], [feature]: { ...own, main, all } } } });
  }

  /** On a server: that of the server, or the one of this profile alone, which may not be there yet. */
  choiceOf({ id: profile, name }: Pick<Profile, 'id' | 'name'>, feature: string, kind: 'computer' | 'own'): Login {
    const at = kind === 'own' ? ownAt(profile, feature) : '';
    return this.state.get().logins.find((l) => l.feature === feature && l.kind === kind && l.at === at) ?? { id: `l-${randomUUID().slice(0, 13)}`, feature, name, kind, at };
  }
  take(profile: string, login: Login): void {
    const { logins } = this.state.get();
    if (!logins.some((l) => l.id === login.id)) this.save({ logins: [...logins, login] });
    this.use(profile, login.id, 'main');
  }
  /** Logins from before on a server, of which nobody has said that they are wanted. */
  takeDoubts(): Array<{ profile: string; feature: string }> {
    return this.doubts.splice(0);
  }
  /** Nothing was ever done with it, so the profile has that of the server. The files stay. */
  withdraw(profile: string, feature: string): void {
    const { logins, uses } = this.state.get();
    const { id: main } = this.choiceOf({ id: profile, name: '' }, feature, 'computer');
    this.save({ logins: logins.filter((l) => l.id !== uses[profile]![feature]!.main), uses: { ...uses, [profile]: { ...uses[profile], [feature]: { main, all: [main], before: main } } } });
  }

  /** The profiles that have it. */
  usersOf(id: string): string[] {
    return Object.entries(this.state.get().uses).flatMap(([profile, of]) => (Object.values(of).some((u) => u.all.includes(id)) ? [profile] : []));
  }

  /** With what is in the folder that Vibeness has kept for it; one of the user stays as it is. */
  remove(id: string): void {
    const login = this.get(id);
    if (login.kind === 'computer') throw new Error('The login of this computer is always there');
    const { logins, removed } = this.state.get();
    for (const profile of this.usersOf(id)) this.use(profile, id, null);
    this.save({ logins: logins.filter((l) => l.id !== id), removed: [...removed, id] });
    if (login.kind === 'own') rmSync(path.join(this.data, login.at), { recursive: true, force: true });
  }

  /** A profile is gone. Its logins stay. */
  leave(profile: string): void {
    const { [profile]: _, ...uses } = this.state.get().uses;
    this.save({ uses });
  }
}
