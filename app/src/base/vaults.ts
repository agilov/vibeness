import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { cell, type Cell } from '../kernel/cell.ts';
import type { Keychain } from '../platform/keychain.ts';
import type { Profile } from './profiles.ts';

/** `text`: as it is, where there is no keychain. `sealed`: with the key that is in it. */
type Value = { text: string } | { sealed: string };
interface Secret {
  id: string;
  /** Such as the variable that it is for. */
  name: string;
  /** Of the last change. */
  at: number;
  value: Value;
}
interface Vault {
  id: string;
  name: string;
  secrets: Secret[];
}
interface Kept {
  /** Of the format. A higher one is of a later Vibeness and is left alone. */
  v: 1;
  vaults: Vault[];
  /** The one of each profile. */
  uses: Record<string, string>;
  /** What the key is called in the keychain. */
  key: string | null;
}

/** What windows know of them. */
export interface VaultInfo {
  id: string;
  name: string;
  secrets: Array<Omit<Secret, 'value'>>;
}
export interface VaultsInfo {
  vaults: VaultInfo[];
  uses: Record<string, string>;
  /** Why there are none now, although there may be some in the file. */
  problem: string | null;
}

export const LONGEST_SECRET = 100_000;
const NONE: Kept = { v: 1, vaults: [], uses: {}, key: null };
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isSecret = (s: unknown) => isRecord(s) && typeof s.id === 'string' && typeof s.name === 'string' && typeof s.at === 'number' && isRecord(s.value) && typeof (s.value.text ?? s.value.sealed) === 'string';
const isVault = (v: unknown) => isRecord(v) && typeof v.id === 'string' && typeof v.name === 'string' && Array.isArray(v.secrets) && v.secrets.every(isSecret);
const isKept = (value: unknown): value is Kept => {
  if (!isRecord(value) || value.v !== 1 || !Array.isArray(value.vaults) || !value.vaults.every(isVault) || !isRecord(value.uses) || (value.key !== null && !/^[\w-]+$/.test(String(value.key)))) return false;
  const ids = new Set(value.vaults.map((v: Vault) => v.id));
  return Object.values(value.uses).every((id) => ids.has(id as string));
};
const nameOf = (name: unknown): string => {
  const text = String(name ?? '').trim().slice(0, 100);
  if (!text) throw new Error('The vault needs a name');
  return text;
};
/** As the user calls it, for people. Which variable it goes into is a matter of each file. */
const secretName = (name: unknown): string => {
  const text = String(name ?? '').trim();
  if (!text) throw new Error('The secret needs a name');
  if (text.length > 100 || /\p{C}/u.test(text)) throw new Error('The name of a secret is one line of at most 100 characters');
  return text;
};

/** Secrets of the user by name. A profile has exactly one vault, and others may have the same. See docs/ENTITIES.md. */
export class Vaults {
  private readonly kept: Cell<Kept> = cell<Kept>(NONE);
  private readonly file: string;
  private isOpen = false;
  private problem: string | null = null;
  private asked: Promise<Buffer> | null = null;

  constructor(home: string, private readonly keychain: Keychain | null) {
    this.file = path.join(home, 'data', 'vaults.json');
  }

  readonly state = { get: (): VaultsInfo => this.info(), subscribe: (listener: () => void) => this.kept.subscribe(listener) };
  private info(): VaultsInfo {
    const { vaults, uses } = this.kept.get();
    return { vaults: vaults.map(({ id, name, secrets }) => ({ id, name, secrets: secrets.map(({ value: _, ...secret }) => secret) })), uses, problem: this.problem };
  }

  /** Not before the core before is gone, as with profiles. */
  open(): void {
    this.isOpen = true;
    if (!existsSync(this.file)) return;
    let text: string;
    try {
      text = readFileSync(this.file, 'utf8');
    } catch (error) {
      // It may be as good as ever, so nothing is put in its place.
      return this.fail(`The vaults cannot be read: ${(error as Error).message}. Start Vibeness again once that is solved`);
    }
    try {
      const kept: unknown = JSON.parse(text);
      if (isKept(kept)) return this.kept.set(kept);
      if (isRecord(kept) && typeof kept.v === 'number' && kept.v > 1) return this.fail('The vaults were saved by a later version of Vibeness. Update it to use them');
    } catch {
      // As below.
    }
    const aside = `${this.file}.damaged-${Date.now()}`;
    renameSync(this.file, aside);
    console.error(`vaults.json is damaged and now in ${aside}`);
  }

  private fail(problem: string): void {
    this.problem = problem;
    console.error(problem);
    this.kept.set({ ...NONE });
  }

  private save(change: Partial<Kept>): void {
    if (this.problem) throw new Error(this.problem);
    const next = { ...this.kept.get(), ...change };
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(`${this.file}.tmp`, JSON.stringify(next, null, 2), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
    this.kept.set(next);
  }

  private get(id: string): Vault {
    const found = this.kept.get().vaults.find((v) => v.id === id);
    if (!found) throw new Error('This vault is not there');
    return found;
  }
  private change(id: string, secrets: (all: Secret[]) => Secret[]): void {
    this.get(id);
    this.save({ vaults: this.kept.get().vaults.map((v) => (v.id === id ? { ...v, secrets: secrets(v.secrets) } : v)) });
  }

  /** A new profile gets an empty one. */
  adopt({ id: profile, name }: Pick<Profile, 'id' | 'name'>): void {
    const { vaults, uses } = this.kept.get();
    if (!this.isOpen || this.problem || uses[profile]) return;
    const own: Vault = { id: `v-${randomUUID().slice(0, 13)}`, name, secrets: [] };
    this.save({ vaults: [...vaults, own], uses: { ...uses, [profile]: own.id } });
  }

  of(profile: string): VaultInfo {
    const { vaults, uses } = this.info();
    const found = vaults.find((v) => v.id === uses[profile]);
    if (!found) throw new Error(this.problem ?? 'This profile has no vault yet');
    return found;
  }
  usersOf = (id: string): string[] => Object.entries(this.kept.get().uses).flatMap(([profile, used]) => (used === id ? [profile] : []));

  add(name: string): string {
    const id = `v-${randomUUID().slice(0, 13)}`;
    this.save({ vaults: [...this.kept.get().vaults, { id, name: nameOf(name), secrets: [] }] });
    return id;
  }
  rename(id: string, name: string): void {
    this.get(id);
    this.save({ vaults: this.kept.get().vaults.map((v) => (v.id === id ? { ...v, name: nameOf(name) } : v)) });
  }
  use(profile: string, id: string): void {
    this.get(id);
    if (!this.kept.get().uses[profile]) throw new Error('There is no such profile');
    this.save({ uses: { ...this.kept.get().uses, [profile]: id } });
  }
  remove(id: string): void {
    this.get(id);
    if (this.usersOf(id).length > 0) throw new Error('A profile has this vault');
    this.save({ vaults: this.kept.get().vaults.filter((v) => v.id !== id) });
  }
  /** A profile is gone. What is in its vault stays; an empty one that nobody has would only be in the way. */
  leave(profile: string): void {
    if (this.problem) return;
    const { [profile]: id, ...uses } = this.kept.get().uses;
    this.save({ uses, vaults: this.kept.get().vaults.filter((v) => v.id !== id || v.secrets.length > 0 || Object.values(uses).includes(v.id)) });
  }

  // ── What is in them ──

  /** One of this name is replaced. */
  async set(vault: string, name: string, text: unknown): Promise<void> {
    this.get(vault);
    const called = secretName(name);
    if (typeof text !== 'string' || text === '') throw new Error('The secret has no value');
    if (text.length > LONGEST_SECRET) throw new Error('This is too long for a secret');
    const id = this.get(vault).secrets.find((s) => s.name === called)?.id ?? `s-${randomUUID().slice(0, 13)}`;
    const value = await this.seal(id, text);
    this.change(vault, (all) => [...all.filter((s) => s.id !== id && s.name !== called), { id, name: called, at: Date.now(), value }].sort((a, b) => a.name.localeCompare(b.name)));
  }
  forget(vault: string, name: string): void {
    this.change(vault, (all) => all.filter((s) => s.name !== name));
  }
  /** For whoever puts it where the user has allowed it, and never for a window or an agent. */
  async read(vault: string, name: string): Promise<string> {
    const found = this.get(vault).secrets.find((s) => s.name === name);
    if (!found) throw new Error(`There is no ${name} in the vault`);
    if ('text' in found.value) return found.value.text;
    const all = Buffer.from(found.value.sealed, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', await this.key(false), all.subarray(0, 12)).setAAD(Buffer.from(found.id)).setAuthTag(all.subarray(12, 28));
    return Buffer.concat([decipher.update(all.subarray(28)), decipher.final()]).toString('utf8');
  }

  private async seal(id: string, text: string): Promise<Value> {
    if (!this.keychain) return { text };
    const start = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', await this.key(true), start).setAAD(Buffer.from(id));
    const sealed = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return { sealed: Buffer.concat([start, cipher.getAuthTag(), sealed]).toString('base64') };
  }

  /** Asked once. A no is not remembered. */
  private key(mayMake: boolean): Promise<Buffer> {
    this.asked ??= this.findKey(mayMake).catch((error) => {
      this.asked = null;
      throw error;
    });
    return this.asked;
  }
  private async findKey(mayMake: boolean): Promise<Buffer> {
    const { key: name, vaults } = this.kept.get();
    const isGone = () => new Error('The key of the vaults is not in the keychain of this computer, so what is in them cannot be read. Remove the secrets and enter them again');
    if (!this.keychain) throw isGone();
    const found = name === null ? null : await this.keychain.read(name);
    if (found) return found;
    // Another key would make the loss final, should the first one come back.
    if (!mayMake || vaults.some((v) => v.secrets.some((s) => 'sealed' in s.value))) throw isGone();
    const made = `vaults-${randomUUID().slice(0, 13)}`;
    const key = await this.keychain.make(made);
    this.save({ key: made });
    return key;
  }
}
