import { statSync } from 'node:fs';
import os from 'node:os';
import { AgentKind, ChatPlaces, feature, type LoginOf } from '@vibeness/sdk';
import { bringable, readChat, type OldChat } from './chat.ts';
import { agentOf, isThere, oldHome, readOrder, readProfiles, readSubagents, threadsIn, threadsOf, type OldProfile } from './old.ts';
import type { FoundProfile, FoundSession, Job, Result } from './types.ts';

/** What is here already. */
interface Known {
  /** By their old ids. */
  profiles: Record<string, string>;
  /** By profile and chat there. `mark`: as it was when it came. */
  chats: Record<string, { chat: string; mark: string }>;
  /** By profile, agent and session. */
  sessions: Record<string, string>;
}
type Seen = Pick<OldChat, 'id' | 'title' | 'mark' | 'provider'>;
interface Scan {
  chats: Seen[];
  damaged: number;
}

const IDLE: Job = { there: false, offer: true, status: 'idle', done: 0, all: 0, result: null };
/** So often the window hears how far it is. */
const TELL_MS = 250;
const RECENT = 10;
const FOUND = 30;
const NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity', pi: 'Pi' };
const NOTHING: Result = { brought: 0, profiles: 0, failed: 0, unsent: 0, notes: [] };
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export default feature((v) => {
  const home = oldHome();
  const known = v.state<Known>('known', { profiles: {}, chats: {}, sessions: {} }, { view: () => ({ profiles: {}, chats: {}, sessions: {} }) });
  const job = v.state<Job>('job', IDLE);
  const tell = (change: Partial<Job>) => job.set({ ...job.get(), ...change });
  const isNew = () => v.chats.list.get().length === 0;
  const before = job.get();
  tell({ there: isThere(home), offer: before.offer && isNew(), status: before.status === 'running' ? 'stopped' : before.status });
  // Whoever has begun without it need not be asked again.
  v.chats.list.subscribe(() => job.get().offer && job.get().status === 'idle' && !isNew() && tell({ offer: false }));

  const keyOf = (profile: string, thread: string) => `${profile} ${thread}`;
  /** Null if it was never brought, or into a profile that is gone. */
  const cameAs = (profile: string, thread: string) => {
    const { profiles, chats } = known.get();
    return v.profiles.list.get().some((p) => p.id === profiles[profile]) ? (chats[keyOf(profile, thread)] ?? null) : null;
  };

  /** What is in the files, as long as they are the same. */
  const scans = new Map<string, { as: string; scan: Promise<Scan> }>();
  const scan = (profile: string): Promise<Scan> => {
    const file = threadsOf(home, profile);
    const { size = 0, mtimeMs = 0 } = statSync(file, { throwIfNoEntry: false }) ?? {};
    const as = `${size} ${mtimeMs}`;
    const last = scans.get(file);
    if (last?.as === as) return last.scan;
    const read = async (): Promise<Scan> => {
      const found: Scan = { chats: [], damaged: 0 };
      try {
        for await (const { chat } of chatsIn(file)) {
          if (chat === 'damaged') found.damaged++;
          else found.chats.push({ id: chat.id, title: chat.title, mark: chat.mark, provider: chat.provider });
        }
      } catch {
        // Not a file of the version that is known, or one that may not be read.
        found.damaged++;
      }
      return found;
    };
    const now = { as, scan: read() };
    scans.set(file, now);
    return now.scan;
  };

  /** Each once, without those in which nothing was said. */
  async function* chatsIn(file: string): AsyncGenerator<{ chat: OldChat | 'damaged' }> {
    const seen = new Set<string>();
    for await (const piece of threadsIn(file)) {
      let chat: OldChat | 'damaged' | null = 'damaged';
      try {
        if ('json' in piece) chat = readChat(piece.json);
      } catch {
        // It is counted.
      }
      if (chat !== null && chat !== 'damaged') {
        if (seen.has(chat.id)) continue;
        seen.add(chat.id);
      }
      if (chat !== null) yield { chat };
    }
  }

  function notesOf(profile: OldProfile, chats: Seen[]): string[] {
    const agents = v.read(AgentKind).get();
    const count = (provider: string) => chats.filter((c) => (c.provider ?? 'agy') === provider).length;
    const others = [...new Set(chats.map((c) => c.provider ?? 'agy'))].filter((id) => !agents.has(agentOf(id)));
    return [
      ...others.map((id) => `${NAMES[id] ?? id} is not here${agentOf(id).startsWith('agents.') ? ' yet. Add it under More agents, and its chats go on' : '. Its chats can be read, but not go on'} (${count(id)}).`),
      ...(profile.ownAntigravity && count('agy') > 0 ? ['Antigravity has one login for all profiles here. Its chats begin anew where that is another one.'] : []),
    ];
  }

  async function look(): Promise<FoundProfile[]> {
    if (!isThere(home)) return [];
    const found: FoundProfile[] = [];
    for (const profile of readProfiles(home)) {
      const { chats, damaged } = await scan(profile.id);
      const came = chats.map((c) => ({ ...c, as: cameAs(profile.id, c.id) }));
      const target = known.get().profiles[profile.id];
      const { id, name, color = '#8b5cf6', icon } = profile;
      found.push({
        id, name, color, icon, damaged,
        chats: chats.length,
        fresh: came.filter((c) => !c.as).length,
        changed: came.filter((c) => c.as && v.chats.has(c.as.chat) && c.as.mark !== c.mark).map((c) => c.title),
        removed: came.filter((c) => c.as && !v.chats.has(c.as.chat)).length,
        here: target !== undefined && (v.profiles.list.get().some((p) => p.id === target) || 'removed'),
        notes: notesOf(profile, chats),
      });
    }
    return found;
  }
  v.action('look', look);

  /** The profile here that is the one there. A chat goes on only with the login it was made with. */
  function profileFor(old: OldProfile, notes: string[]): string {
    const { list, change, set, loginOf } = v.profiles;
    const came = known.get().profiles[old.id];
    if (list.get().some((p) => p.id === came)) return came!;
    const has = (id: string, feature: string) => loginOf(id, feature).settings;
    const agent = old.agent && v.read(AgentKind).get().has(agentOf(old.agent)) ? agentOf(old.agent) : undefined;
    const looks = { name: old.name, ...(old.color && { color: old.color }), ...(old.icon && { icon: old.icon }), ...(old.folder && { folder: old.folder }) };
    // The first one there is the first one here, unless the user has made it something else.
    const first = list.get()[0]!;
    const isUnused = !v.chats.list.get().some((c) => c.profile === first.id);
    const isSame = Object.entries(old.logins).every(([feature, { login, ...rest }]) => {
      const now = has(first.id, feature);
      return now.login === login && (!('path' in rest) || now.path === rest.path);
    });
    const isUsual = Object.keys(old.logins).every((feature) => (has(first.id, feature).login ?? 'computer') === 'computer');
    const isFirst = old.id === 'default' && (isSame || (isUnused && isUsual));
    const id = isFirst ? first.id : v.profiles.add(looks);
    // Whoever has gone through the first steps has chosen these.
    if (isFirst && isUnused && !first.agent) change(id, looks);
    if (agent && (!isFirst || !first.agent)) change(id, { agent });
    if (!isFirst || !isSame)
      for (const [feature, login] of Object.entries(old.logins)) {
        try {
          if (login.login === 'folder') set(id, feature, 'path', login.path);
          set(id, feature, 'login', login.login);
        } catch (error) {
          notes.push(`The login of ${NAMES[feature]} in ${old.name} has to be chosen in Features: ${messageOf(error)}`);
        }
      }
    // What came into a profile that is gone comes anew.
    const chats = Object.fromEntries(Object.entries(known.get().chats).filter(([key]) => !key.startsWith(`${old.id} `)));
    known.set({ ...known.get(), chats, profiles: { ...known.get().profiles, [old.id]: id } });
    return id;
  }

  /** Where the chats were in the old list, for those that arrive. */
  const places = new Map<string, ReturnType<typeof readOrder>>();
  v.add(ChatPlaces, (profile) => {
    const old = Object.entries(known.get().profiles).find(([, id]) => id === profile)?.[0];
    const order = old === undefined ? undefined : places.get(old);
    return order ? order((thread) => fresh.get(keyOf(old!, thread)) ?? known.get().chats[keyOf(old!, thread)]?.chat ?? null) : null;
  });
  /** Came a moment ago and is not written down yet. */
  const fresh = new Map<string, string>();

  let isOver = false;
  v.onStop(() => void (isOver = true));

  async function bringAll(wanted: string[]): Promise<void> {
    const profiles = readProfiles(home).filter((p) => wanted.includes(p.id));
    const result: Result = { ...NOTHING, notes: [] };
    let done = 0;
    let news: Known['chats'] = {};
    let told = performance.now();
    const keep = () => {
      if (Object.keys(news).length > 0) known.set({ ...known.get(), chats: { ...known.get().chats, ...news } });
      news = {};
      fresh.clear();
      tell({ done });
      told = performance.now();
    };
    for (const old of profiles) {
      const target = profileFor(old, result.notes);
      result.profiles++;
      places.set(old.id, readOrder(home, old.id));
      try {
        for await (const { chat } of chatsIn(threadsOf(home, old.id))) {
          if (isOver) return;
          if (chat !== 'damaged' && !cameAs(old.id, chat.id)) {
            try {
              const id = await v.chats.bring(bringable(chat, target, readSubagents(home, chat.id), os.homedir()));
              fresh.set(keyOf(old.id, chat.id), id);
              news[keyOf(old.id, chat.id)] = { chat: id, mark: chat.mark };
              result.brought++;
              result.unsent += chat.unsent;
            } catch (error) {
              if (isOver) return;
              result.failed++;
              console.error(`A chat could not be brought: ${messageOf(error)}`);
            }
            done++;
          }
          if (performance.now() - told > TELL_MS) keep();
        }
      } catch (error) {
        result.notes.push(`The chats of ${old.name} cannot be read: ${messageOf(error)}`);
      }
      keep();
    }
    tell({ status: 'done', done, result });
  }

  v.action('bring', ({ profiles }: { profiles: string[] }) => {
    if (job.get().status === 'running') return;
    tell({ status: 'running', done: 0, all: 0, result: null });
    const run = async () => {
      const all = (await look()).filter((p) => profiles.includes(p.id));
      tell({ all: all.reduce((sum, p) => sum + p.fresh, 0) });
      await bringAll(all.map((p) => p.id));
    };
    run().catch((error) => isOver || tell({ status: 'done', result: { ...NOTHING, notes: [messageOf(error)] } }));
  });
  v.action('go-on', () => tell({ offer: false }));

  // ── What the programs of the agents have kept ──

  const loginIn = (agent: string, profile: string): LoginOf => v.profiles.loginOf(profile, v.read(AgentKind).get().get(agent)!.feature);
  const cameFrom = (profile: string, agent: string, session: string): string | null => {
    const own = known.get().sessions[`${profile} ${agent} ${session}`];
    if (own && v.chats.has(own)) return own;
    return v.chats.list.get().find((c) => c.profile === profile && c.agent === agent && c.session === session)?.id ?? null;
  };

  /** The last ones, or those with all the words in their title or folder. */
  v.action('sessions', async ({ query }: { query: string }, _, profile): Promise<{ found: FoundSession[]; more: number; errors: string[] }> => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const errors: string[] = [];
    const lists = await Promise.all(
      [...v.read(AgentKind).get()].map(async ([agent, { value }]) => {
        try {
          return ((await value.sessions?.list(loginIn(agent, profile))) ?? []).map((s) => ({ ...s, agent }));
        } catch (error) {
          errors.push(`${value.title}: ${messageOf(error)}`);
          return [];
        }
      }),
    );
    const all = lists.flat().filter(({ title, folder }) => words.every((w) => `${title} ${folder}`.toLowerCase().includes(w))).sort((a, b) => b.at - a.at);
    const found = all.map(({ agent, id, title, folder, at }) => ({ agent, id, title, folder, at, chat: cameFrom(profile, agent, id) }));
    // Without a question, only what is not here is of interest.
    const shown = words.length > 0 ? found : found.filter((s) => s.chat === null);
    const most = words.length > 0 ? FOUND : RECENT;
    return { found: shown.slice(0, most), more: Math.max(0, shown.length - most), errors };
  });

  const opening = new Map<string, Promise<string>>();
  /** As a copy: what is said here does not go into the conversation of the program. Returns the chat. */
  v.action('open', ({ agent, id }: { agent: string; id: string }, _, profile): Promise<string> => {
    const key = `${profile} ${agent} ${id}`;
    const open = async () => {
      const there = cameFrom(profile, agent, id);
      if (there) return there;
      const kept = await v.read(AgentKind).get().get(agent)?.value.sessions?.read(loginIn(agent, profile), id);
      if (!kept) throw new Error('This chat is gone, or nothing was said in it');
      // One that was removed here may come again: the user has asked for this very one.
      const chat = await v.chats.bring({ ...kept, profile, agent, key: `${key} ${Date.now()}`, session: id, copy: true });
      known.set({ ...known.get(), sessions: { ...known.get().sessions, [key]: chat } });
      return chat;
    };
    let one = opening.get(key);
    if (!one) opening.set(key, (one = open().finally(() => opening.delete(key))));
    return one;
  });
});
