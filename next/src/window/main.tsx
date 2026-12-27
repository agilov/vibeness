import { useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import type { FeatureInfo } from '../base/features.ts';
import { cell, derived } from '../kernel/cell.ts';
import { Loader, type Wanted } from '../kernel/loader.ts';
import { Points, type Choices } from '../kernel/point.ts';
import type { Scope } from '../kernel/scope.ts';
import { DRAWING_FAILED, Guard, One, Root, type DrawingFailed, type WindowApi } from '../sdk/window.tsx';
import { startAppearance } from '../../../packages/ui/src/theme.ts';
import { Connection } from './connection.ts';

/** Set by whoever serves the page; the desktop puts the token into the address. */
const given = (window as { __VIBENESS__?: { base: string; token: string; folder?: string } }).__VIBENESS__;
const token = given?.token ?? (location.hash.slice(1) || sessionStorage.getItem('token') || '');
if (!given) {
  sessionStorage.setItem('token', token);
  history.replaceState(null, '', location.pathname);
  // A key added to the address of an open window: the browser does not load the page again by itself.
  addEventListener('hashchange', () => location.reload());
}

startAppearance();
const connection = new Connection(given?.base ?? '', token);
const points = new Points();
const loader = new Loader();
const infos = connection.state<FeatureInfo[]>('base.features');
const choices = connection.state<Choices>('base.choices');
choices.subscribe(() => points.choices.set(choices.get() ?? {}));

const remembered = (name: string) => {
  const key = `vibeness-next:${name}`;
  const value = cell<string | null>(localStorage.getItem(key));
  value.subscribe(() => (value.get() === null ? localStorage.removeItem(key) : localStorage.setItem(key, value.get()!)));
  return value;
};
const folder = cell(given?.folder ?? '/tmp');
/** The next window begins with the last choice. */
const kept = remembered('start');
const start = cell<ReturnType<WindowApi['app']['start']['get']>>({ wants: {}, ...JSON.parse(kept.get() ?? '{}') });
start.subscribe(() => kept.set(JSON.stringify(start.get())));
const app: WindowApi['app'] = { chat: remembered('chat'), page: cell<string | null>(null), draft: cell(''), folder, start };

const chats = derived(() => connection.state<ReturnType<WindowApi['base']['chats']['get']>>('base.chats').get() ?? []);
const agents = derived(() => connection.state<ReturnType<WindowApi['base']['agents']['get']>>('base.agents').get() ?? []);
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

const api = (id: string, scope: Scope): WindowApi => ({
  id,
  add: (point, value, options) => scope.onStop(points.add(id, point, value, options)),
  read: (point) => points.read(point),
  live: (name) => connection.state(`${id}.${name}`),
  call: (action, args) => connection.call(`${id}.${action}`, args),
  onStop: (end) => scope.onStop(end),
  base: {
    client: connection.client,
    connected: connection.connected,
    safe: connection.safe,
    agents,
    chats,
    chat: (chat) => connection.chat(chat),
    features,
    failed,
    choices: derived(() => choices.get() ?? {}),
    call: (action, args) => connection.call(action, args),
  },
  app,
});

/** Styles of features come after those of the app, and leave with the feature. */
async function addStyles(address: string, scope: Scope): Promise<void> {
  const style = document.createElement('style');
  style.textContent = `@layer features {\n${await (await fetch(address)).text()}\n}`;
  document.head.append(style);
  scope.onStop(() => style.remove());
}

async function begin({ id, hash, ui, css }: FeatureInfo, scope: Scope): Promise<void> {
  if (css) await addStyles(connection.address(`/built/${hash}/${css}`), scope);
  const half = await import(connection.address(`/built/${hash}/${ui}`));
  if (typeof half.default !== 'function') throw new Error('ui.tsx has no default export');
  await half.default(api(id, scope));
}

const sync = () => {
  const wanted = new Map<string, Wanted>();
  for (const info of infos.get() ?? []) if (info.hash && info.ui) wanted.set(info.id, { hash: info.hash, start: (scope) => begin(info, scope) });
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

const root = points.read(Root);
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
