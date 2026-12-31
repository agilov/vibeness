import { Camera, Crop, Crosshair, X } from 'lucide-react';
import { AboveComposer, cell, CHIP, ComposerAction, ComposerMenu, derived, feature, IconButton, isMac, ToolLook, useLive, type NewChip } from '@vibeness/sdk/window/internal';
import { BeforeSend } from '@vibeness/sdk/window/preview';
import './page.css';

/** What the tools of the agent are doing, by their names behind `page_`. */
const DOING: Record<string, string> = {
  list_tabs: 'Listing open tabs',
  use_tab: 'Going to another tab',
  get_state: 'Inspecting live page',
  get_console_logs: 'Reading console logs',
  get_dom: 'Inspecting DOM',
  hover: 'Hovering element',
  click: 'Clicking element',
  type: 'Typing in page',
  scroll: 'Scrolling page',
  screenshot: 'Capturing screenshot',
  wait_for_update: 'Waiting for the page',
};
const TOOL = /(?:^|\W|_)page_(\w+)$/;

interface Picked {
  name: string;
  selector: string;
  html: string;
  about?: string;
  stacks?: unknown;
  files?: unknown;
}
interface Place {
  name: string;
  file: string;
  line?: number;
}
const placeOf = ({ file, line }: Place) => `${file}${line ? `:${line}` : ''}`;

/** The component or the tag, and where it was written. The file is left out when it is named after the component. */
function chipOf({ name, selector, html, about = '' }: Picked, places: Place[]): NewChip {
  const [own] = places;
  const file = own?.file.split('/').at(-1) ?? '';
  const where = own && (file.replace(/\.[^.]+$/, '') === name ? placeOf({ ...own, file: '' }) : placeOf({ ...own, file }));
  const sources = places.map((p, i) => (i === 0 ? `Source: ${placeOf(p)}` : `<${p.name || 'Component'}> is used at: ${placeOf(p)}`));
  // Nothing but a tag says little.
  const what = where ? `${name} ${where}` : /^[a-z]/.test(name) ? selector.split(' > ').at(-1)! : name;
  return { kind: 'note', name: what, text: [...sources, `Selector: ${selector}`, about, `HTML:\n${html}`].filter(Boolean).join('\n') };
}

/** Talks to the script in the page (`src/devtools/inject.ts`), which has no React and no key: what is for the core goes through here. */
export default feature((v) => {
  const say = (message: object) => window.parent.postMessage({ vibeness: message }, location.origin);

  // ── This tab ──

  /**
   * A secret that stays with the tab over a reload. While the page is open it is not in the store: a tab that is made as a copy
   * of this one gets a copy of the store, too, and has to be another tab.
   */
  const KEPT = 'vibeness:tab';
  let key = '';
  const takeKey = () => {
    key = key || sessionStorage.getItem(KEPT) || crypto.randomUUID();
    sessionStorage.removeItem(KEPT);
  };
  const leaveKey = () => sessionStorage.setItem(KEPT, key);
  takeKey();
  window.addEventListener('pagehide', leaveKey);
  window.addEventListener('pageshow', takeKey);

  let tab: object | null = null;
  const onTab = (next: object) => {
    const isNew = tab === null;
    tab = next;
    if (isNew) v.follow<object>('tab', () => ({ ...tab, key }), say);
    else void v.call('tab', { ...tab, key }).catch(() => {});
  };
  // The page may be loaded again before it has heard under which name its message was taken.
  const SENDING = 'vibeness:sending';
  // The agent works in the tab from which it was asked.
  let claiming: ReturnType<typeof setTimeout> | undefined;
  /** Until the core has heard it: the page may be loaded once more, or not be known there yet. */
  const claim = (message: string, end = Date.now() + 15_000) => {
    clearTimeout(claiming);
    const sending = sessionStorage.getItem(SENDING);
    void v.call('sent', { key, message }).then(
      // Another one may be on its way by now.
      () => void (sessionStorage.getItem(SENDING) === sending && sessionStorage.removeItem(SENDING)),
      () => void (Date.now() < end && (claiming = setTimeout(() => claim(message, end), 500))),
    );
  };
  const claimSent = () => v.app.sent.get() && claim(v.app.sent.get()!);
  const stopSent = v.app.sent.subscribe(claimSent);
  // The field may be there before this is, and somebody has been quick.
  claimSent();
  v.add(BeforeSend, () => {
    sessionStorage.setItem(SENDING, String(Date.now()));
    return '';
  });
  const since = Number(sessionStorage.getItem(SENDING));
  let stopLooking = () => {};
  if (since && Date.now() - since < 20_000) {
    // A new chat had no name yet. In any other one, somebody else may have written at the same time.
    const own = v.app.chat.get();
    const look = () => {
      const chat = v.chats.list.get().find((c) => c.at >= since && (own === null || c.id === own));
      if (!chat) return;
      stopLooking();
      const source = v.chats.live(chat.id);
      const read = () => {
        const message = source.get().messages.find((m) => m.role === 'user' && m.at >= since);
        if (!message) return;
        stopLooking();
        claim(message.id);
      };
      stopLooking = source.subscribe(read);
      read();
    };
    stopLooking = v.chats.list.subscribe(look);
    look();
  } else sessionStorage.removeItem(SENDING);

  // ── What the page says ──

  const trouble = cell<string | null>(null);
  const attach = (chips: NewChip[]) => {
    const { text, chips: before } = v.app.draft.get();
    v.app.draft.set({ text: `${text}${text && !/\s$/.test(text) ? ' ' : ''}${chips.map(() => `${CHIP} `).join('')}`, chips: [...before, ...chips] });
  };
  const onPicked = async (picked: Picked[]) => {
    const places = await Promise.all(picked.map(({ stacks, files }) => (stacks || files ? v.call<Place[]>('locate', { stacks, files }).catch(() => []) : [])));
    attach(picked.map((p, i) => chipOf(p, places[i]!)));
  };
  let isFolded = false;
  const onMessage = ({ origin, source, data }: MessageEvent) => {
    const said = data?.vibeness;
    if (origin !== location.origin || source !== window.parent || !said) return;
    if (said.tab) onTab(said.tab);
    else if (said.ran) void v.call('ran', said.ran).catch(() => {});
    else if (said.picked) void onPicked(said.picked);
    else if (said.taken) {
      trouble.set(said.taken.error ? `Screenshot failed: ${said.taken.error}` : null);
      if (said.taken.data) attach([{ kind: 'file', ...said.taken }]);
    } else if (said.shell) {
      // Whoever opens it wants to write. A draft that is set anew puts the keyboard into the field.
      if (isFolded && !said.shell.folded && (document.activeElement ?? document.body) === document.body) v.app.draft.set({ ...v.app.draft.get() });
      isFolded = said.shell.folded;
      // The header keeps clear of the buttons of the window, as anywhere else.
      for (const side of ['left', 'right'] as const) document.documentElement.style.setProperty(`--window-controls-inset-${side}`, `${said.shell.clear?.[side] ?? 0}px`);
    }
  };

  // ── The sign at the crystal ──

  const badge = derived(() => {
    const all = v.chats.list.get().map((c) => c.status);
    return all.includes('asks') ? 'asks' : all.includes('working') ? 'works' : null;
  });
  const tellBadge = () => say({ badge: badge.get() });

  window.addEventListener('message', onMessage);
  const stopBadge = v.chats.list.subscribe(tellBadge);
  v.onStop(() => {
    leaveKey();
    stopSent();
    clearTimeout(claiming);
    stopLooking();
    stopBadge();
    window.removeEventListener('message', onMessage);
    window.removeEventListener('pagehide', leaveKey);
    window.removeEventListener('pageshow', takeKey);
  });
  say({ hello: true });
  tellBadge();

  // ── What is to be seen ──

  const pick = () => say({ pick: true });
  function Pick() {
    return <IconButton label="Pick an element of the page" about={`Pick an element (${isMac ? '⌘' : 'Ctrl+'}E)`} icon={Crosshair} onClick={pick} />;
  }
  function Trouble() {
    const text = useLive(trouble);
    return text && (
      <p role="alert" className="page-trouble">
        <span>{text}</span>
        <button type="button" aria-label="Close" onClick={() => trouble.set(null)}><X size={12} /></button>
      </p>
    );
  }
  v.add(ComposerAction, Pick);
  v.add(AboveComposer, Trouble);
  v.add(ComposerMenu, { title: 'Pick an element', icon: Crosshair, key: 'e', run: pick }, { name: 'pick', order: -3 });
  v.add(ComposerMenu, { title: 'Attach page screenshot', icon: Camera, run: () => say({ picture: 'page' }) }, { name: 'picture', order: -2 });
  v.add(ComposerMenu, { title: 'Screenshot area', icon: Crop, run: () => say({ picture: 'area' }) }, { name: 'area', order: -1 });
  const toolOf = ({ name, title }: { name?: string; title: string }) => DOING[TOOL.exec(name ?? '')?.[1] ?? ''] ?? DOING[TOOL.exec(title)?.[1] ?? ''];
  v.add(ToolLook, { match: (call) => toolOf(call) !== undefined, label: (call) => toolOf(call)! });
});
