import { Camera, Crop, Crosshair, X } from 'lucide-react';
import { useState } from 'react';
import { cell, CHIP, derived, feature, isMac, useLive, type NewChip } from '@vibeness/sdk/window';
import { AboveComposer, ComposerAction, ComposerMenu } from '@features/composer';
import { ToolLook } from '@features/feed';
import { Card } from '@features/panel';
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
  // The agent works in the tab from which it was asked.
  const stopSent = v.app.sent.subscribe(() => v.app.sent.get() && void v.call('sent', { key, message: v.app.sent.get() }).catch(() => {}));

  // ── What the page says ──

  const trouble = cell<string | null>(null);
  const attach = (chips: NewChip[]) => {
    const { text, chips: before } = v.app.draft.get();
    v.app.draft.set({ text: `${text}${text && !/\s$/.test(text) ? ' ' : ''}${chips.map(() => `${CHIP} `).join('')}`, chips: [...before, ...chips] });
  };
  const onPicked = async (picked: Picked[]) => {
    const places = await Promise.all(picked.map(({ stacks }) => (stacks ? v.call<Place[]>('locate', { stacks }).catch(() => []) : [])));
    attach(picked.map((p, i) => chipOf(p, places[i]!)));
  };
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
      // The header keeps clear of the buttons of the window, as anywhere else.
      for (const side of ['left', 'right'] as const) document.documentElement.style.setProperty(`--window-controls-inset-${side}`, `${said.shell.clear?.[side] ?? 0}px`);
    }
  };

  // ── Keys, and the sign at the crystal ──

  const onKey = (e: KeyboardEvent) => {
    if (e.code === 'Period' && !e.altKey && !e.shiftKey && (isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) {
      e.preventDefault();
      say({ shell: 'fold' });
    } else if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing && !document.querySelector('[role=menu], [role=listbox], [role=dialog], [role=alertdialog]')) say({ shell: 'fold' });
  };
  const badge = derived(() => {
    const all = v.base.chats.get().map((c) => c.status);
    return all.includes('asks') ? 'asks' : all.includes('working') ? 'works' : null;
  });
  const tellBadge = () => say({ badge: badge.get() });

  window.addEventListener('message', onMessage);
  window.addEventListener('keydown', onKey);
  const stopBadge = v.base.chats.subscribe(tellBadge);
  v.onStop(() => {
    leaveKey();
    stopSent();
    stopBadge();
    window.removeEventListener('message', onMessage);
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('pagehide', leaveKey);
    window.removeEventListener('pageshow', takeKey);
  });
  say({ hello: true });
  tellBadge();

  // ── What is to be seen ──

  const pick = () => say({ pick: true });
  function Pick() {
    return (
      <button type="button" className="dt-mic-btn" aria-label="Pick an element of the page" title={`Pick an element (${isMac ? '⌘' : 'Ctrl+'}E)`} onMouseDown={(e) => e.preventDefault()} onClick={pick}>
        <Crosshair size={15} />
      </button>
    );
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
  function About() {
    const [title] = useState(() => window.parent.document.title);
    const folder = useLive(v.app.folder);
    return <p style={{ margin: 0 }}>{title}<br /><small>{folder}</small></p>;
  }
  v.add(ComposerAction, Pick);
  v.add(AboveComposer, Trouble);
  v.add(ComposerMenu, { title: 'Pick an element', icon: Crosshair, key: 'e', run: pick }, { name: 'pick', order: -3 });
  v.add(ComposerMenu, { title: 'Attach page screenshot', icon: Camera, run: () => say({ picture: 'page' }) }, { name: 'picture', order: -2 });
  v.add(ComposerMenu, { title: 'Screenshot area', icon: Crop, run: () => say({ picture: 'area' }) }, { name: 'area', order: -1 });
  v.add(Card, { title: 'Page', render: About });
  const toolOf = ({ name, title }: { name?: string; title: string }) => DOING[TOOL.exec(name ?? '')?.[1] ?? ''] ?? DOING[TOOL.exec(title)?.[1] ?? ''];
  v.add(ToolLook, { match: (call) => toolOf(call) !== undefined, label: (call) => toolOf(call)! });
});
