import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { isActive, type ChatSummary } from '../base/chat.ts';
import type { Profile } from '../base/profiles.ts';
import { cell, derived, type Cell } from '../kernel/cell.ts';
import { headOf, sealedFiles } from '../program/releases.ts';
import type { Cloud } from './cloud.ts';
import { checkUrl, type Address } from './dial.ts';
import type { Identity } from './identity.ts';
import { idAt } from './ids.ts';
import { Link, type LinkState } from './link.ts';
import { readLink } from './pairing.ts';
import type { AgentThere } from './setup.ts';
import { ANSWERS, readAgents, readChats, readFile, readJournalLine, readName, readProfiles } from './untrusted.ts';
import { lineOf } from './wire.ts';

interface Kept {
  id: string;
  name: string;
  /** The profiles of this computer that see it. */
  profiles: string[];
  address: Address;
  /** Until it has let us in. */
  secret?: string;
  /** Neither side has said yes yet. Not kept: after a new start it begins anew. */
  asks?: true;
}

/** A host as a window sees it: without its key. */
export interface HostInfo extends LinkState {
  id: string;
  name: string;
  profiles: string[];
  way: 'direct' | 'cloud';
  /** Of one that is reached straight. */
  url: string | null;
  node: string;
  /** It is being paired, and nothing of it is known yet. */
  isNew: boolean;
}

interface Heard {
  chats: ChatSummary[];
  /** By their names there. */
  states: Record<string, unknown>;
}

export interface HostsOptions {
  identity: Identity;
  cloud: Cloud | null;
  home: string;
  release: string;
  version: string;
  profiles(): Profile[];
  /** Whether what a feature keeps there is wanted here. */
  isWanted(feature: string): boolean;
  /** A state of a host, or that it is gone. */
  onState(host: string, name: string, value: unknown): void;
}

const MOST_STATES = 100;
/** Of what a feature keeps there, such as the list of its shells. */
const MOST_LETTERS = 1_000_000;
const packed = promisify(gzip);

/**
 * The other computers whose chats are shown here. The core of the desktop is the way to them, and not the window: so a window has
 * one connection as before, no page and no feature gets hold of a key, and what a host says is looked at in one place.
 */
export class Hosts {
  readonly list: Cell<HostInfo[]> = cell<HostInfo[]>([]);
  private readonly heard = cell<Record<string, Heard>>({});
  /** All their chats, each with the name of its host in front. */
  readonly chats = derived(() => this.list.get().flatMap(({ id, state, profiles }) => (this.heard.get()[id]?.chats ?? []).filter((c) => profiles.includes(c.profile)).map((c) => shown(id, state === 'online', c))));
  private kept: Kept[] = [];
  private readonly links = new Map<string, Link>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private isClosed = false;

  constructor(private readonly options: HostsOptions) {}

  private get file(): string {
    return path.join(this.options.home, 'data', 'hosts.json');
  }
  private fileOf = (id: string) => path.join(this.options.home, 'data', 'hosts', `${id}.json`);

  open(): void {
    if (existsSync(this.file)) {
      try {
        this.kept = JSON.parse(readFileSync(this.file, 'utf8')) as Kept[];
        if (!this.kept.every((h) => h.id && h.address?.key && h.address.node && Array.isArray(h.profiles))) throw new Error('not a list of hosts');
      } catch (error) {
        this.kept = [];
        const aside = `${this.file}.damaged-${Date.now()}`;
        renameSync(this.file, aside);
        console.error(`The list of hosts is damaged and now in ${aside}: ${error}`);
      }
    }
    for (const host of this.kept) {
      this.remember(host.id);
      this.begin(host);
    }
  }

  /** What it had the last time, so that its chats keep their places while it is away. */
  private remember(id: string): void {
    try {
      const { chats, states } = JSON.parse(readFileSync(this.fileOf(id), 'utf8')) as Heard;
      this.heard.set({ ...this.heard.get(), [id]: { chats: readChats(chats), states: {} } });
      for (const [name, value] of Object.entries(states)) this.hear(id, name, value);
    } catch {
      // Nothing yet.
    }
  }

  private forget(id: string): void {
    const { [id]: gone, ...heard } = this.heard.get();
    for (const name of Object.keys(gone?.states ?? {})) this.options.onState(id, name, undefined);
    this.heard.set(heard);
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    rmSync(this.fileOf(id), { force: true });
  }

  private write(file: string, value: unknown): void {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.tmp`, JSON.stringify(value), { mode: 0o600 });
    renameSync(`${file}.tmp`, file);
  }

  private save(kept: Kept[]): void {
    this.write(this.file, kept.filter((h) => !h.asks));
    this.kept = kept;
    this.show();
  }
  private change(id: string, change: Partial<Kept>): void {
    this.save(this.kept.map((h) => (h.id === id ? { ...h, ...change } : h)));
  }

  private show(): void {
    this.list.set(
      this.kept.flatMap(({ id, name, profiles, address, asks }) => {
        const link = this.links.get(id);
        return link ? [{ id, name, profiles, way: address.mode, url: address.url ?? null, node: address.node, isNew: asks === true, ...link.now }] : [];
      }),
    );
  }

  private begin({ id, address, asks }: Kept): Link {
    const fresh = new Set<string>();
    const link = new Link({
      address, version: this.options.version, identity: this.options.identity, cloud: this.options.cloud, asks: asks === true,
      name: os.hostname().replace(/\.local$/, ''),
      secret: () => this.kept.find((h) => h.id === id)?.secret,
      profiles: () => this.profilesOf(id),
      release: () => this.release(),
      on: {
        change: () => this.show(),
        met: (name) => {
          const { secret, asks, name: own } = this.kept.find((h) => h.id === id) ?? {};
          if (secret === undefined && !asks) return;
          this.change(id, { secret: undefined, asks: undefined, name: own || line(name) || 'Host' });
        },
        said: (value) => {
          if (typeof value.state === 'string') fresh.add(value.state);
          this.said(id, value);
        },
        fresh: () => fresh.clear(),
        // What it does not have any more it has not said.
        begun: () => Object.keys(this.heard.get()[id]?.states ?? {}).forEach((name) => fresh.has(name) || this.hear(id, name, undefined)),
      },
    });
    this.links.set(id, link);
    this.show();
    link.connect();
    return link;
  }

  /** The names and signs of the profiles that go there. Neither their settings nor their logins. */
  private profilesOf(id: string): object[] {
    const { profiles } = this.kept.find((h) => h.id === id)!;
    return this.options.profiles().filter((p) => profiles.includes(p.id)).map((p) => ({ id: p.id, name: p.name, color: p.color, icon: p.icon }));
  }

  // ── What a host says ──

  private said(id: string, value: Record<string, unknown>): void {
    if (typeof value.state === 'string') this.hear(id, value.state, value.value);
    else if (typeof value.gone === 'string') this.hear(id, value.gone, undefined);
  }

  private hear(id: string, name: string, value: unknown): void {
    const known = this.heard.get()[id] ?? { chats: [], states: {} };
    if (name === 'base.chats') {
      this.heard.set({ ...this.heard.get(), [id]: { ...known, chats: value === undefined ? [] : readChats(value) } });
      return this.later(id);
    }
    const [, feature = '', of] = /^([\w-]{1,80})\.[\w-]{1,80}(?:@([\w-]{1,100}))?$/.exec(name) ?? [];
    if (of !== undefined && !this.kept.find((h) => h.id === id)?.profiles.includes(of)) return;
    const read = name === 'base.profiles' ? readProfiles : name.startsWith('base.agents@') ? readAgents : feature !== 'base' && this.options.isWanted(feature) ? small : null;
    if (!read) return;
    const { [name]: before, ...rest } = known.states;
    if (value !== undefined && before === undefined && Object.keys(rest).length >= MOST_STATES) return;
    const next = value === undefined ? undefined : read(value);
    this.heard.set({ ...this.heard.get(), [id]: { ...known, states: next === undefined ? rest : { ...rest, [name]: next } } });
    this.options.onState(id, name, next);
    this.later(id);
  }

  private later(id: string): void {
    if (this.timers.has(id) || this.isClosed) return;
    this.timers.set(id, setTimeout(() => this.keep(id), 1_000));
  }
  /** Shells end with their host, and are not worth it. */
  private keep(id: string): void {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    const heard = this.heard.get()[id];
    if (heard) this.write(this.fileOf(id), { chats: heard.chats, states: Object.fromEntries(Object.entries(heard.states).filter(([name]) => name.startsWith('base.'))) });
  }

  // ── What is asked of one ──

  private find(id: string): { kept: Kept; link: Link } {
    const kept = this.kept.find((h) => h.id === id);
    const link = this.links.get(id);
    if (!kept || !link) throw new Error('This host was removed');
    return { kept, link };
  }

  /** `key`: the same call has the same one, also when another core asks again. */
  async call(id: string, action: string, args: unknown, profile: string, key?: string): Promise<unknown> {
    const { kept, link } = this.find(id);
    if (!kept.profiles.includes(profile)) throw new Error(`${kept.name} does not belong to this profile`);
    const answer = await link.ask({ call: key ?? randomBytes(16).toString('hex'), action, args, profile }, kept.name, lineFor(args));
    if (action === 'chats.create') return idAt(id, readName(answer));
    // Of a feature: its half in the window looks at it.
    return action.startsWith('chats.') || action.startsWith('agents.') || action.startsWith('profiles.') ? (ANSWERS[action]?.(answer) ?? null) : answer;
  }

  follow(id: string, name: string, args: unknown, profile: string, on: (data: unknown) => void, again: () => void): () => void {
    const { link } = this.find(id);
    if (name !== 'chats.journal') return link.follow(name, args, profile, on, again);
    return link.follow(name, args, profile, (data) => {
      const read = readJournalLine(data);
      on({ ...read, events: read.events.map((e) => (e.type === 'created' ? { ...e, id: idAt(id, e.id) } : e)) });
    }, again);
  }

  async fileIn(id: string, chat: string, file: string): Promise<{ type: string; bytes: Buffer }> {
    const { kept, link } = this.find(id);
    const { ok, data } = await link.askFile({ file: { chat, id: file } }, kept.name);
    return readFile(ok, data);
  }

  /** Which agents it has. Right after it was added they are on their way. */
  async agentsAt(id: string, profile: string): Promise<AgentThere[]> {
    // They may have been installed since it looked the last time.
    await this.call(id, 'base.look', {}, profile).catch(() => {});
    const listed = () => (this.heard.get()[id]?.states[`base.agents@${profile}`] ?? []) as ReturnType<typeof readAgents>;
    for (let n = 0; n < 50 && listed().length === 0; n++) await new Promise((r) => setTimeout(r, 100));
    return Promise.all(
      listed().filter((a) => a.signIn).map(async (a) => {
        const account = a.missing ? null : ((await this.call(id, 'agents.account', { agent: a.id }, profile).catch(() => null)) as { signedIn: boolean } | null);
        return { title: a.title, missing: a.missing !== null, signedIn: account?.signedIn ?? null };
      }),
    );
  }

  /** What every host that is there says to the same question. One that is late or cannot has said nothing. */
  async askAll(action: string, args: unknown, profile: string, ms = 3_000): Promise<Array<{ host: string; value: unknown }>> {
    const there = this.list.get().filter((h) => h.state === 'online' && h.profiles.includes(profile));
    const said = await Promise.all(
      there.map(({ id }) =>
        Promise.race([this.call(id, action, args, profile).then((value) => [{ host: id, value }]), new Promise<[]>((r) => setTimeout(() => r([]), ms))]).catch(() => []),
      ),
    );
    return said.flat();
  }

  // ── What the user does with them ──

  /** With a link that the server has shown. It stays only if the server lets us in. */
  async add(link: string, profile: string, name = ''): Promise<string> {
    const { mode, url, node, key, secret } = readLink(link);
    const address: Address = { mode, node, key, ...(url !== undefined && { url: checkUrl(url) }) };
    const known = this.kept.find((h) => h.address.key === key);
    const host: Kept = known
      ? { ...known, address, secret, asks: undefined, profiles: [...new Set([...known.profiles, profile])], ...(name.trim() && { name: line(name) }) }
      : { id: `h-${randomBytes(4).toString('hex')}`, name: line(name), profiles: [profile], address, secret };
    this.stop(host.id);
    this.save([...this.kept.filter((h) => h.id !== host.id), host]);
    const own = this.begin(host);
    const reason = await new Promise<string | null>((resolve) => {
      const look = () => {
        const { state, why } = own.now;
        if (state === 'connecting') return;
        clearTimeout(late);
        stop();
        resolve(state === 'online' || state === 'outdated' ? null : (why ?? 'It does not answer'));
      };
      const late = setTimeout(() => (stop(), resolve('It does not answer')), 20_000);
      const stop = this.list.subscribe(look);
      look();
    });
    if (reason === null) return host.id;
    this.stop(host.id);
    // As it was before.
    this.save(known ? this.kept.map((h) => (h.id === known.id ? known : h)) : this.kept.filter((h) => h.id !== host.id));
    if (known) this.begin(known);
    throw new Error(reason);
  }

  /** Without a link, one of the account. It stays only when somebody has seen the same code on both computers, and said so on both. */
  pair(node: string, profile: string): string {
    const server = this.options.cloud?.state.get().servers.find((s) => s.node === node);
    if (!server) throw new Error('This server is no longer in the account');
    const known = this.kept.find((h) => h.address.node === node);
    if (known && !known.asks) throw new Error(`It is here already, as ${known.name}`);
    if (known) this.drop(known.id);
    const host: Kept = { id: `h-${randomBytes(4).toString('hex')}`, name: server.name, profiles: [profile], address: { mode: 'cloud', node, key: server.key }, asks: true };
    this.save([...this.kept, host]);
    this.begin(host);
    return host.id;
  }

  trust(id: string): void {
    this.find(id).link.trust();
  }

  /** Those that are reached through the cloud: this computer has come to an account, or left it. */
  reach(): void {
    for (const { id, address } of this.kept) if (address.mode === 'cloud') this.links.get(id)?.again();
  }

  rename(id: string, name: string): void {
    this.find(id);
    if (!line(name)) throw new Error('The host needs a name');
    this.change(id, { name: line(name) });
  }

  /** In which profiles its chats are seen. */
  assign(id: string, profiles: string[]): void {
    const { kept } = this.find(id);
    const all = this.options.profiles().map((p) => p.id);
    const chosen = all.filter((p) => profiles.includes(p));
    if (chosen.length === 0) throw new Error('A host belongs to one profile at least');
    this.stop(id);
    this.change(id, { profiles: chosen });
    this.begin({ ...kept, profiles: chosen });
  }

  retry(id: string): void {
    this.find(id).link.hurry();
  }

  /** What it has stays there. It forgets this computer if it hears of it. */
  async remove(id: string): Promise<void> {
    const { kept, link } = this.find(id);
    if (kept.asks) return this.drop(id);
    link.leave();
    await new Promise((r) => setTimeout(r, 100));
    this.drop(id);
  }
  private drop(id: string): void {
    this.stop(id);
    this.save(this.kept.filter((h) => h.id !== id));
    this.forget(id);
  }

  private stop(id: string): void {
    this.links.get(id)?.close();
    this.links.delete(id);
  }

  /** A profile is gone. A host that was in no other goes with it. */
  async leave(profile: string): Promise<void> {
    for (const { id, profiles } of [...this.kept]) {
      if (!profiles.includes(profile)) continue;
      if (profiles.length > 1) this.assign(id, profiles.filter((p) => p !== profile));
      else await this.remove(id);
    }
  }

  private packing: Promise<{ head: string; file: Buffer }> | null = null;
  /** As it lies here, with the signature it came with. One from development has none, and only some servers take it. */
  private release(): Promise<{ head: string; file: Buffer }> {
    return (this.packing ??= (async () => {
      const head = headOf(this.options.release);
      return { head, file: Buffer.concat([Buffer.from(`${head}\n`), await packed(sealedFiles(this.options.release, head))]) };
    })().finally(() => setTimeout(() => (this.packing = null), 60_000).unref?.()));
  }

  /** What was asked has no answer then: the window asks the next core, under the same number. */
  close(): void {
    this.isClosed = true;
    for (const id of [...this.links.keys()]) {
      if (this.timers.has(id)) this.keep(id);
      this.links.get(id)?.close(true);
    }
  }
}

const small = (value: unknown): unknown => {
  if (JSON.stringify(value).length > MOST_LETTERS) throw new Error('The host sends too much');
  return value;
};
/** What is done in one chat or shell has its order; the others need not wait for it. */
function lineFor(args: unknown): number {
  const { chat, id } = (typeof args === 'object' && args !== null ? args : {}) as { chat?: unknown; id?: unknown };
  const name = chat ?? id;
  return typeof name === 'string' ? lineOf(name) : 0;
}
const line = (text: unknown) => String(text ?? '').replace(/[\p{C}]/gu, ' ').trim().slice(0, 100);

/** Nobody knows what goes on at a host that is not there. */
function shown(host: string, isThere: boolean, chat: ChatSummary): ChatSummary {
  const id = idAt(host, chat.id);
  if (isThere) return { ...chat, id };
  return { ...chat, id, status: chat.status === 'working' || chat.status === 'asks' ? 'idle' : chat.status, subagents: chat.subagents.map((a) => (isActive(a) ? { ...a, state: 'stopped' as const } : a)) };
}
