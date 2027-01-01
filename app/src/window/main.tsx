import { useSyncExternalStore, type ComponentType } from 'react';
import { createRoot } from 'react-dom/client';
import type { FeatureInfo } from '../base/features.ts';
import { cell, derived, type Cell, type Readable } from '../kernel/cell.ts';
import { Loader, type Wanted } from '../kernel/loader.ts';
import { Points, type Choices, type Entry, type Point } from '../kernel/point.ts';
import type { Scope } from '../kernel/scope.ts';
import { Root } from '../sdk/preview.ts';
import { type LoginsInfo, type VaultsInfo, CALLED, DRAWING_FAILED, Guard, One, type Called, type DrawingFailed, type Pane, type WindowApi } from '../sdk/window-internal.tsx';
import { startAppearance } from '@vibeness/ui';
import type { Profile, Settings } from '../base/profiles.ts';
import type { RelayState } from '../hosts/own-relay.ts';
import type { HostInfo } from '../hosts/hosts.ts';
import { hostOf } from '../hosts/ids.ts';
import { named } from '../sdk/shown.ts';
import { Connection } from './connection.ts';
import { keepDrafts } from './drafts.ts';
import { openly } from './openly.tsx';
import { panes, readPlaces } from './panes.ts';
import { keepProfile } from './profile.ts';

/** Set by whoever serves the page; the desktop puts the token into the address. */
const given = (window as { __VIBENESS__?: { base: string; token: string; folder?: string } }).__VIBENESS__;
/** What a window of its own was opened for (`ownWindow`). */
const asked = new URLSearchParams(given ? '' : location.search);
const token = given?.token ?? (location.hash.slice(1) || sessionStorage.getItem('token') || '');
if (!given) {
  sessionStorage.setItem('token', token);
  history.replaceState(null, '', location.pathname);
  // A key added to the address of an open window: the browser does not load the page again by itself.
  addEventListener('hashchange', () => location.reload());
}

startAppearance();
{
  // After the first click of two, something else may have moved under the pointer: "New group" where "Undo" was, the microphone where
  // "Send" was. The second one was not meant for it.
  let first: { control: Element | null; at: number } | null = null;
  const controlOf = (at: EventTarget | null) => {
    const element = at instanceof Element ? at : null;
    const label = element?.closest('label');
    return label ? (label.control ?? label) : (element?.closest('button, a, input, select, summary, [role]') ?? null);
  };
  window.addEventListener('click', (e: MouseEvent) => {
    const control = controlOf(e.composedPath()[0] ?? null);
    // Without a first one, as when it only brought the window to the front, there is nothing to protect from.
    if (e.detail < 2) first = { control, at: e.timeStamp };
    else if (first && e.timeStamp - first.at < 500 && control !== first.control && control?.matches('button, a, input, select, summary')) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  }, true);
}
const connection = new Connection(given?.base ?? '', token, () => location.reload());
const loader = new Loader();
const infos = connection.state<FeatureInfo[]>('base.features');
const choices = connection.state<Choices>('base.choices');
/** Of Vibeness itself, or made out of one of those. */
const points = new Points((id) => infos.get()?.some((f) => f.id === id && (f.origin === 'release' || f.customized)) ?? false);
choices.subscribe(() => points.choices.set(choices.get() ?? {}));

/** Of this window, also after loading it again. A new window begins where the last one was changed, if it is for all. */
const remembered = (name: string, forAll = true) => {
  const key = `vibeness:${name}`;
  const value = cell<string | null>(sessionStorage.getItem(key) ?? (forAll ? localStorage.getItem(key) : null));
  value.subscribe(() => {
    for (const store of forAll ? [sessionStorage, localStorage] : [sessionStorage]) {
      if (value.get() === null) store.removeItem(key);
      else store.setItem(key, value.get()!);
    }
  });
  return value;
};
if (asked.has('chat')) {
  // The browser gives a window that was opened from another one a copy of what that one remembered.
  for (const name of ['page', 'panel', 'host', 'panes']) sessionStorage.removeItem(`vibeness:${name}`);
  sessionStorage.setItem('vibeness:alone', 'true');
  sessionStorage.setItem('vibeness:chat', asked.get('chat')!);
  if (asked.has('profile')) sessionStorage.setItem('vibeness:profile', asked.get('profile')!);
}
/** It was opened for one chat, and where the next window begins is not up to it. */
const isAlone = sessionStorage.getItem('vibeness:alone') === 'true';
const folder = cell(given?.folder ?? '');
const start = cell<ReturnType<WindowApi['app']['start']['get']>>({ wants: {} });
const lastChat = remembered('chat', !isAlone);
const lastPanes = remembered('panes', false);
const shown = panes(readPlaces(lastPanes.get()) ?? { all: [{ id: 'a', chat: lastChat.get() }], at: 'a' });
const { chat, places } = shown;
places.subscribe(() => {
  lastChat.set(chat.get());
  lastPanes.set(places.get().all.length > 1 ? JSON.stringify(places.get()) : null);
});
const subagent = cell<{ chat: string; id: string } | null>(null);
places.subscribe(() => !places.get().all.some((p) => p.chat === subagent.get()?.chat) && subagent.set(null));
const page = remembered('page', false);
const allHosts = connection.state<HostInfo[]>('base.hosts');
const hosts = derived(() => (allHosts.get() ?? []).filter((h) => h.profiles.includes(connection.profile.get())));
const logins = connection.state<LoginsInfo>('base.logins');
const vaults = connection.state<VaultsInfo>('base.vaults');
const relay = connection.state<RelayState>('base.relay');
const host = remembered('host', false);
// The settings are about this computer.
const here = derived(() => (page.get() !== null ? null : chat.get() !== null ? hostOf(chat.get()) : host.get()));
connection.here = here;

const profiles = derived(() => connection.state<Profile[]>('base.profiles').get() ?? []);
const allChats = connection.state<ReturnType<WindowApi['chats']['list']['get']>>('base.chats');
const chats = derived(() => (allChats.get() ?? []).filter((c) => c.profile === connection.profile.get() && !c.aside));
const asides = derived(() => (allChats.get() ?? []).filter((c) => c.profile === connection.profile.get() && c.aside));
type Agents = WindowApi['agents'];
const ownAgents = connection.own<ReturnType<Agents['get']>>('base.agents');
const agentsOf = new Map<string | null, Agents>([[null, derived(() => ownAgents.get() ?? [])]]);
/** Hosts have no signs of their own to draw, so an agent has the one it has here. */
const agentsAt = (at: string | null): Agents => {
  let found = agentsOf.get(at);
  if (!found) {
    const there = connection.own<ReturnType<Agents['get']>>('base.agents', () => at);
    found = derived(() => (there.get() ?? []).map((a) => ({ ...a, mark: ownAgents.get()?.find((l) => l.id === a.id)?.mark ?? null })));
    agentsOf.set(at, found);
  }
  return found;
};
const agents = derived(() => agentsAt(here.get()).get());
const NOBODY: string[] = [];
const offered = connection.state<string[]>('base.offered');
const ownSettings = connection.own<Record<string, Settings>>('base.settings');
const settings = derived(() => ownSettings.get() ?? {});
const NONE: Settings = {};
const login = cell<string | null>(null);
keepProfile({ connection, profiles, host, folder, start, login, chat, remembered: remembered(given ? 'panel-profile' : 'profile', !isAlone) });
// The chats of the profile before go together, or the one beside would be in the wrong one.
connection.profile.subscribe(() => shown.only(null));
// A host that was removed, or is not for this profile. Until the list is there, nobody knows.
hosts.subscribe(() => allHosts.get() && host.get() !== null && !hosts.get().some((h) => h.id === host.get()) && host.set(null));
// After the profile is known, and before anything is drawn.
const drafts = keepDrafts(connection.profile);
const draft = drafts.follow(chat);
const paneFor = (id: string, of: Readable<string | null>, isFocused: Readable<boolean>): Pane => {
  const at = derived(() => (of.get() !== null ? hostOf(of.get()!) : host.get()));
  return { id, chat: of, draft: drafts.follow(of), here: at, agents: derived(() => agentsAt(at.get()).get()), isFocused };
};
const pane = paneFor('window', chat, cell(true));
const own = new Map((['a', 'b'] as const).map((id) => [id, paneFor(id, derived(() => places.get().all.find((p) => p.id === id)?.chat ?? null), derived(() => places.get().at === id))]));
const app: WindowApi['app'] = {
  profile: connection.profile, chat, host, here, subagent, found: cell<{ chat: string; message: number } | null>(null), page, panel: remembered('panel', false), draft, draftOf: drafts.of,
  sent: cell<string | null>(null), folder, start, login, pane, isAlone,
  panes: {
    all: derived(() => places.get().all.map((p) => own.get(p.id)!)),
    focus: ({ id }) => shown.focus(id as 'a'),
    close: ({ id }) => shown.close(id as 'a'),
    openBeside: shown.openBeside,
    leave: shown.leave,
    begun: shown.begun,
  },
  ownWindow: (id) => void window.open(`${location.pathname}?${new URLSearchParams({ chat: id, profile: connection.profile.get() })}#${token}`, `vibeness ${id}`, 'popup,width=760,height=820'),
};
// One of two that another window has removed. Alone, its place becomes that of the next new chat.
let listed = new Set<string>();
chats.subscribe(() => {
  const next = new Set(chats.get().map((c) => c.id));
  const gone = places.get().all.filter((p) => p.chat !== null && listed.has(p.chat) && !next.has(p.chat));
  listed = next;
  if (places.get().all.length > 1) for (const p of gone) shown.leave(p.chat!);
});
const features = derived(() => infos.get() ?? []);
/** Errors while drawing, each with the version of the feature: another one begins without them. */
const undrawn = cell<Record<string, { hash: string; error: string }>>({});
window.addEventListener(DRAWING_FAILED, (event) => {
  const { feature, error } = (event as CustomEvent<DrawingFailed>).detail;
  const hash = loader.status.get()[feature]?.hash;
  if (hash) undrawn.set({ ...undrawn.get(), [feature]: { hash, error } });
});
const failed = derived(() =>
  Object.fromEntries(
    Object.entries(loader.status.get()).flatMap(([id, { hash, error }]) => {
      const drawing = undrawn.get()[id];
      const reason = error ?? (drawing?.hash === hash ? drawing.error : null);
      return reason ? [[id, reason]] : [];
    }),
  ),
);

function kept<T>(key: string, initial: T, store: Storage): Cell<T> {
  let value = initial;
  try {
    const found = store.getItem(key);
    if (found !== null) value = JSON.parse(found);
  } catch {
    // From another time.
  }
  const made = cell(value);
  // Undefined is no JSON: then it is as if nothing had been kept.
  made.subscribe(() => (made.get() === undefined ? store.removeItem(key) : store.setItem(key, JSON.stringify(made.get()))));
  return made;
}

/** Whether the core half of a feature works where the window is. */
const hereFor = (id: string) => (infos.get()?.find((f) => f.id === id)?.hosts === 'there' ? here.get() : null);
/** What of the base depends on where it is. What is about a chat says so by itself. */
const isThere = (action: string) => ['chats.create', 'agents.ask', 'agents.account'].includes(action);

const call = <R,>(action: string, args?: unknown, at = isThere(action) ? here.get() : null): Promise<R> => connection.call<R>(action, args, at);
const api = (id: string, scope: Scope): Omit<WindowApi, 'base'> => ({
  id,
  add: (point, value, options) => {
    const remove = points.add(id, point as Point<any, any>, value, options);
    scope.onStop(remove);
    return remove;
  },
  read: (point) => points.read(point as Point<any, any>),
  live: (name) => connection.own(`${id}.${name}`, () => hereFor(id)),
  kept: (name, initial, { own = false } = {}) => {
    named('What is kept as', name);
    return kept(`vibeness:feature:${id}:${name}`, initial, own ? sessionStorage : localStorage);
  },
  settings: derived(() => settings.get()[id] ?? NONE),
  call: (action, args, at = hereFor(id)) => {
    const call = connection.call<any>(`${id}.${action}`, args, at);
    const tell = (end: Pick<Called, 'result' | 'error'>) => void window.dispatchEvent(new CustomEvent<Called>(CALLED, { detail: { feature: id, action, args, ...end } }));
    call.then((result) => tell({ result }), (error) => tell({ error: error instanceof Error ? error.message : String(error) }));
    return call;
  },
  follow: (name, args, on) => {
    const end = connection.follow(`${id}.${name}`, args, on, hereFor(id));
    scope.onStop(end);
    return end;
  },
  onStop: (end) => scope.onStop(end),
  client: connection.client,
  connected: connection.connected,
  profiles,
  agents,
  chats: {
    list: chats,
    live: (chat) => connection.chat(chat),
    create: (chat) => call('chats.create', chat),
    send: (chat, text, chips) => call('chats.send', { chat, text, chips }),
    stop: (chat) => call('chats.stop', { chat }),
    rename: (chat, title) => call('chats.rename', { chat, title }),
  },
  app,
});

/** What the features of Vibeness itself get on top of that. */
const base: WindowApi['base'] = {
  safe: connection.safe,
  settings,
  agentsAt,
  hosts,
  allHosts: derived(() => allHosts.get() ?? []),
  logins,
  vaults,
  relay,
  asides,
  offered: derived(() => offered.get() ?? NOBODY),
  file: (chat, file) => connection.address(`/file?chat=${chat}&id=${file}`),
  features,
  failed,
  choices: derived(() => choices.get() ?? {}),
  rooms: points.rooms,
  call: (action, args, at) => call(action, args, at),
};

/** Styles of features come after those of the app, and leave with the feature. */
async function addStyles(address: string, scope: Scope): Promise<void> {
  const style = document.createElement('style');
  style.textContent = `@layer features {\n${await (await fetch(address)).text()}\n}`;
  document.head.append(style);
  scope.onStop(() => style.remove());
}

async function begin({ id, hash, ui, css, internal }: FeatureInfo, scope: Scope): Promise<void> {
  if (css) await addStyles(connection.address(`/built/${hash}/${css}`), scope);
  const half = await import(connection.address(`/built/${hash}/${ui}`));
  if (typeof half.default !== 'function') throw new Error('ui.tsx has no default export');
  const open = api(id, scope);
  await half.default(internal ? { ...open, base } : openly(open));
}

const fetched = new Set<string>();
const sync = () => {
  const wanted = new Map<string, Wanted>();
  for (const info of infos.get() ?? []) if (info.hash && info.ui) wanted.set(info.id, { hash: info.hash, start: (scope) => begin(info, scope) });
  // They begin one after the other, but nobody has to wait for each to be fetched in turn.
  for (const { hash, ui } of infos.get() ?? []) {
    if (!hash || !ui || fetched.has(hash)) continue;
    fetched.add(hash);
    document.head.append(Object.assign(document.createElement('link'), { rel: 'modulepreload', href: connection.address(`/built/${hash}/${ui}`) }));
  }
  void loader.sync(wanted);
};
infos.subscribe(sync);

/** What is left when nothing draws the window: why, and enough to repair it. */
function Rescue() {
  const all = useSyncExternalStore(features.subscribe, features.get);
  const errors = useSyncExternalStore(failed.subscribe, failed.get);
  const connected = useSyncExternalStore(connection.connected.subscribe, connection.connected.get);
  const refused = useSyncExternalStore(connection.refused.subscribe, connection.refused.get);
  if (refused)
    return (
      <main className="vx-rescue">
        <h1>The window was opened without its key</h1>
        <p>Open the whole address that Vibeness printed when it started, with the part after #.</p>
      </main>
    );
  if (!connected || all.length === 0) return null;
  const broken = all.filter((f) => f.error || errors[f.id]);
  if (broken.length === 0) return null;
  return (
    <main className="vx-rescue">
      <h1>The window cannot be drawn</h1>
      {broken.map((f) => (
        <p key={f.id}>
          <b>{f.name}</b> {f.error ?? errors[f.id]}{' '}
          {f.customized && <button onClick={() => void connection.call('features.restore', { id: f.id })}>Back to the original</button>}
        </p>
      ))}
    </main>
  );
}

const root = points.read(Root as Point<ComponentType, Entry<ComponentType> | null>);
function App() {
  const entry = useSyncExternalStore(root.subscribe, root.get);
  return entry ? (
    <Guard feature="window">
      <One entry={entry} props={{}} />
    </Guard>
  ) : (
    <Rescue />
  );
}
createRoot(document.getElementById('root')!).render(<App />);
