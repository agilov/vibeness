import { PanelLeft, PanelRight, Plus, Settings, Sparkles, X } from 'lucide-react';
import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { All, Banner, cell, Command, Composer, derived, feature, Feed, isShortcut, NO_CHAT, OF, One, Page, Panel, shortcut, TitleAction, TopAction, useDerived, useLive, usePopover } from '@vibeness/sdk/window/internal';
import { First, OverWindow, Root, Sidebar, Top } from '@vibeness/sdk/window/preview';
import { FeatureMenu } from './off.tsx';
import './desktop.css';

/** The key of no panel: the list of them. */
const MENU = 'menu';
/** What the user goes on writing. `/vibe` tells the agent how tools are made (hosts/tools.ts). */
const VIBE = '/vibe make new tool for me: ';
/** The same numbers are in desktop.css. */
const [LEAST_PANEL, LEAST_CHAT] = [300, 320];

export default feature((v) => {
  const none = cell(NO_CHAT);
  const showsKeys = cell(false);
  const { page, panel, chat: chosen } = v.app;

  /** 0 when it is folded away. */
  const width = v.kept('width', 270);
  let wide = width.get() || 270;
  /** Where the window is drawn. Web DevTools may stand beside it, so that is not all of the browser. */
  const edges = () => document.body.getBoundingClientRect();
  const room = cell(Math.round(edges().width));
  /** Not enough for three, however narrow they are. */
  const isTight = derived(() => room.get() <= 960);
  /** There is no room for the sidebar, the chat and a panel. */
  const isNarrow = derived(() => isTight.get() || room.get() < (width.get() || wide) + LEAST_PANEL + LEAST_CHAT);
  const sizes = new ResizeObserver(() => room.set(Math.round(edges().width)));
  sizes.observe(document.body);
  v.onStop(() => sizes.disconnect());
  /** The panel is what was opened last, so the sidebar gives way. */
  const givesWay = () => isNarrow.get() && panel.get() !== null;
  const fold = () => {
    if (!givesWay()) return width.set(width.get() ? 0 : wide);
    panel.set(null);
    width.set(wide);
  };
  const setWidth = (next: number) => width.set((wide = Math.round(Math.min(480, Math.max(200, next)))));
  /** 0 until the user has moved its edge: then the window decides. */
  const panelWidth = v.kept('panel-width', 0);
  const setPanelWidth = (next: number) => panelWidth.set(Math.round(Math.min(room.get() * 0.7, Math.max(300, next))));

  const newChat = () => {
    // Whoever asks for a chat has had enough of the first steps.
    for (const { value } of v.read(First).get()) if (value.isNeeded.get()) value.skip?.();
    page.set(null);
    chosen.set(null);
  };
  const vibe = () => {
    newChat();
    // Tools of the user are on this computer.
    v.app.host.set(null);
    const { text, chips } = v.app.draft.get();
    // What was typed there already is not lost.
    v.app.draft.set({ text: text.startsWith(VIBE.trim()) ? text : VIBE + text, chips });
  };
  /** Where the settings were left. */
  let lastPage: string | null = null;
  v.onStop(page.subscribe(() => (lastPage = page.get() ?? lastPage)));
  const openSettings = () => {
    const pages = [...v.read(Page).get().keys()];
    page.set(lastPage && pages.includes(lastPage) ? lastPage : (pages[0] ?? null));
  };

  /**
   * The panel that was open before the settings, which comes back after them. One that is opened from there, such as the shell in
   * which an agent is signed in, stands beside them.
   */
  let away: string | null = null;
  let wasOpen = page.get() !== null;
  v.onStop(page.subscribe(() => {
    const isOpen = page.get() !== null;
    if (isOpen === wasOpen) return;
    wasOpen = isOpen;
    if (isOpen) {
      away = panel.get();
      panel.set(null);
    } else if (panel.get() === null) panel.set(away);
  }));

  v.add(Command, { title: 'New chat', keys: shortcut('n'), run: newChat }, { name: 'new' });
  v.add(Command, { title: 'Fold the sidebar', keys: shortcut('b'), run: fold }, { name: 'fold' });
  v.add(Command, { title: 'Settings', keys: shortcut(','), run: openSettings }, { name: 'settings' });
  v.add(Command, { title: 'Keyboard shortcuts', keys: shortcut('.'), run: () => showsKeys.set(true) }, { name: 'keys' });
  const onKey = (e: globalThis.KeyboardEvent) => {
    const run = isShortcut(e, 'n') ? newChat : isShortcut(e, 'b') ? fold : isShortcut(e, ',') ? openSettings : isShortcut(e, '.') ? () => showsKeys.set(!showsKeys.get()) : null;
    // What is open above the settings closes first, and has taken the key then.
    if (e.key === 'Escape' && !e.defaultPrevented && page.get() !== null) {
      e.preventDefault();
      return page.set(null);
    }
    if (!run) return;
    e.preventDefault();
    run();
  };
  window.addEventListener('keydown', onKey);
  v.onStop(() => window.removeEventListener('keydown', onKey));

  /** A line that can be dragged, or moved with the arrow keys. */
  function Edge({ side, label, now, set, onDoubleClick }: { side: 'left' | 'right'; label: string; now: number; set(width: number): void; onDoubleClick(): void }) {
    const at = (e: PointerEvent) => (side === 'left' ? e.clientX - edges().left : edges().right - e.clientX);
    const drop = (e: PointerEvent<HTMLDivElement>) => delete e.currentTarget.dataset.dragging;
    return (
      <div
        className="desk-edge" data-side={side} role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={Math.round(now)} tabIndex={0}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); e.currentTarget.dataset.dragging = 'true'; }}
        onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && set(at(e))}
        onPointerUp={drop} onPointerCancel={drop}
        onDoubleClick={onDoubleClick}
        onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
          const step = { ArrowLeft: -20, ArrowRight: 20 }[e.key];
          if (!step) return;
          e.preventDefault();
          // It may be narrower than it was made.
          set(e.currentTarget.parentElement!.offsetWidth + (side === 'left' ? step : -step));
        }}
      />
    );
  }

  function Choices({ onChoose, role }: { onChoose(key: string): void; role?: 'menuitem' }) {
    const panels = [...useLive(v.read(Panel)).values()];
    const counts = useCounts();
    return (
      <div className="desk-choices">
        {panels.map(({ key, feature: of, value: { icon: Icon, title, keys } }, i) => (
          <button key={key} {...{ [OF]: of }} type="button" role={role} aria-label={counts[i] ? `${title}, ${counts[i]}` : title} onClick={() => onChoose(key)}>
            <Icon size={15} /> {title}
            {counts[i]! > 0 ? <span className="desk-count">{counts[i]}</span> : keys && <kbd>{keys}</kbd>}
          </button>
        ))}
      </div>
    );
  }
  // As text, so that the same numbers are the same value.
  const useCounts = () => JSON.parse(useDerived(() => JSON.stringify([...v.read(Panel).get().values()].map((p) => p.value.count?.() ?? 0)), [])) as number[];

  function PanelPicker() {
    const { ref, isOpen, setOpen, close } = usePopover();
    return (
      <div className="desk-picker" ref={ref}>
        <button type="button" className="desk-icon" aria-label="Choose a panel" title="Choose a panel" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}><Plus size={16} /></button>
        {isOpen && <div className="desk-popover" role="menu" aria-label="Panels"><Choices role="menuitem" onChoose={(key) => { close(); panel.set(key); }} /></div>}
      </div>
    );
  }

  /** What can be done in the chat that is open. */
  function OfTitle() {
    const id = useLive(chosen);
    const known = useLive(v.chats.list).some((c) => c.id === id);
    const chat = useLive(id && known ? v.chats.live(id) : none);
    const entries = useLive(v.read(TitleAction));
    return chat.id ? <All entries={entries} props={{ chat }} /> : null;
  }

  function TopBar({ side, hasTitle, isCovered }: { side: number; hasTitle: boolean; isCovered: boolean }) {
    const top = useLive(v.read(Top));
    const actions = [...useLive(v.read(TopAction)).values()];
    const chatId = useLive(chosen);
    const title = useLive(v.chats.list).find((c) => c.id === chatId)?.title;
    const connected = useLive(v.connected);
    const safe = useLive(v.base.safe);
    const open = useLive(panel);
    const count = useCounts().reduce((sum, n) => sum + n, 0);
    const name = open ? 'Hide the panels' : 'Show the panels';
    return (
      <header className="desk-top" data-quiet={!hasTitle} data-tauri-drag-region>
        <div className="desk-top-left" data-open={side > 0} inert={isCovered} data-tauri-drag-region>
          <button type="button" className="desk-icon" data-active={side > 0} aria-label={side ? 'Fold the sidebar' : 'Show the sidebar'} title={`${side ? 'Fold' : 'Show'} the sidebar (${shortcut('b')})`} onClick={fold}><PanelLeft size={15} /></button>
          <All entries={top} props={{}} />
          <div className="desk-top-actions">
            {actions.map(({ key, feature: of, value: { icon: Icon, title: action, keys, run } }) => (
              <button key={key} {...{ [OF]: of }} type="button" className="desk-icon" aria-label={action} title={keys ? `${action} (${keys})` : action} onClick={run}><Icon size={15} /></button>
            ))}
            <button type="button" className="desk-icon" aria-label="New chat" title={`New chat (${shortcut('n')})`} onClick={newChat}><Plus size={15} /></button>
          </div>
        </div>
        <div className="desk-top-main" inert={isCovered} data-tauri-drag-region>
          {hasTitle && <span className="desk-title" data-tauri-drag-region>{title ?? 'New chat'}</span>}
          {hasTitle && <OfTitle />}
          {safe && <em role="status">Safe mode: your features do not run</em>}
          {!connected && <em>Connecting…</em>}
        </div>
        <div className="desk-top-right" data-open={open !== null} inert={isCovered && open === null} data-tauri-drag-region>
          {open !== null && <PanelPicker />}
          <button type="button" className="desk-icon desk-toggle" data-active={open !== null} aria-label={count ? `${name}, ${count}` : name} title={count ? `${count} waiting for you` : name} aria-expanded={open !== null} onClick={() => panel.set(open === null ? MENU : null)}>
            <PanelRight size={16} />
            {count > 0 && <span className="desk-toggle-count">{count}</span>}
          </button>
        </div>
      </header>
    );
  }

  function Navigation() {
    const now = useLive(page);
    return (
      <div className="desk-nav">
        <h2>Settings</h2>
        <nav aria-label="Settings">
          {[...useLive(v.read(Page)).values()].map(({ key, feature: of, value: { title, icon: Icon } }) => (
            <button key={key} {...{ [OF]: of }} type="button" aria-current={now === key ? 'page' : undefined} onClick={() => page.set(key)}><Icon size={14} /> {title}</button>
          ))}
        </nav>
      </div>
    );
  }

  /** Above the window, which goes on behind it: what is written there, and how far it was scrolled, stays. */
  function SettingsWindow({ children }: { children: ReactNode }) {
    const beside = useLive(panel) !== null;
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
      const before = document.activeElement;
      box.current!.focus();
      return () => {
        // Somebody writes in the panel beside them.
        if (document.activeElement && document.activeElement !== document.body) return;
        // What is behind can take the keyboard again. A draft that is set anew puts it into the message field.
        if (before instanceof HTMLElement && before !== document.body && before.isConnected) before.focus();
        else v.app.draft.set({ ...v.app.draft.get() });
      };
    }, []);
    return (
      <div className="desk-set" data-beside={beside}>
        {/* The second click of two on the button that has opened it does not close it. */}
        <div className="desk-set-back" onMouseDown={(e) => e.button === 0 && e.detail < 2 && page.set(null)} />
        <div className="desk-set-drag" data-tauri-drag-region />
        <div ref={box} className="desk-set-box" role="dialog" aria-modal="true" aria-label="Settings" tabIndex={-1}>
          <Navigation />
          {children}
          <button type="button" className="desk-icon desk-set-close" aria-label="Close the settings" title="Close (Esc)" onClick={() => page.set(null)}><X size={15} /></button>
        </div>
      </div>
    );
  }

  function Side({ width: side, isCovered }: { width: number; isCovered: boolean }) {
    const sidebar = useLive(v.read(Sidebar));
    return (
      <aside className="desk-side" hidden={side === 0} inert={isCovered}>
        <Edge side="left" label="Width of the sidebar" now={side} set={setWidth} onDoubleClick={fold} />
        <div className="desk-side-body"><One entry={sidebar} props={{}} /></div>
        <footer>
          <button type="button" title={`Settings (${shortcut(',')})`} onClick={openSettings}><Settings size={13} /> Settings</button>
        </footer>
      </aside>
    );
  }

  function ChatView() {
    const id = useLive(chosen);
    const known = useLive(v.chats.list).some((c) => c.id === id);
    const chat = useLive(id && known ? v.chats.live(id) : none);
    const feed = useLive(v.read(Feed));
    const composer = useLive(v.read(Composer));
    const banners = useLive(v.read(Banner));
    const shown = chat.id ? chat : null;
    const firsts = useLive(v.read(First));
    const at = useDerived(() => v.read(First).get().findIndex((f) => f.value.isNeeded.get()), []);
    if (!shown && firsts[at]) return <One entry={{ ...firsts[at], value: firsts[at].value.render }} props={{}} />;
    return (
      <section className="desk-chat" data-empty={!shown}>
        {shown && <All entries={banners} props={{ chat: shown }} />}
        <div className="desk-stage">
          {shown ? <One entry={feed} props={{ chat: shown }} /> : <h1>Freedom.</h1>}
          <One entry={composer} props={{ chat: shown }} />
        </div>
      </section>
    );
  }

  function OpenPanel({ name }: { name: string }) {
    const panels = useLive(v.read(Panel));
    const own = useLive(panelWidth);
    const found = panels.get(name);
    // Without its feature, there are the others. It comes back with it.
    const inside: ReactNode = found ? <One entry={{ ...found, value: found.value.render }} props={{}} /> : (
      <div className="desk-menu">
        <Choices onChoose={(key) => panel.set(key)} />
        <button type="button" className="desk-vibe" title="Begins a chat with /vibe" onClick={vibe}><Sparkles size={14} /> Vibecode anything you want now</button>
      </div>
    );
    return (
      <section className="desk-panel" {...(found && { [OF]: found.feature })} data-fills={found?.value.fills ?? false} data-menu={!found} aria-label={found?.value.title ?? 'Panels'}>
        <Edge side="right" label="Width of the panel" now={own} set={setPanelWidth} onDoubleClick={() => panelWidth.set(0)} />
        <div className="desk-panel-body">{inside}</div>
      </section>
    );
  }

  function Window() {
    const now = useLive(page);
    const pages = useLive(v.read(Page));
    const over = useLive(v.read(OverWindow));
    const folded = useLive(width) === 0;
    const open = useLive(panel);
    const ownWidth = useLive(panelWidth);
    const chatId = useLive(chosen);
    const current = now ? pages.get(now) : undefined;
    const isCovered = current !== undefined;
    const narrow = useLive(isNarrow);
    const tight = useLive(isTight);
    const all = useLive(room);
    const side = folded || (narrow && open !== null) ? 0 : width.get() || wide;
    return (
      <div className="desk" data-tight={tight} style={{ '--room': `${all}px`, '--side': `${side}px`, ...(ownWidth > 0 && { '--own-panel': `${ownWidth}px` }) } as CSSProperties}>
        <TopBar side={side} hasTitle={chatId !== null} isCovered={isCovered} />
        <div className="desk-body">
          <Side width={side} isCovered={isCovered} />
          <main className="desk-main" inert={isCovered} data-stage={chatId ? 'chat' : 'welcome'}>
            <ChatView />
          </main>
          {open !== null && <OpenPanel name={open} />}
        </div>
        {current && (
          <SettingsWindow>
            <section key={now} className="desk-page" {...{ [OF]: current.feature }}><One entry={{ ...current, value: current.value.render }} props={{}} /></section>
          </SettingsWindow>
        )}
        <All entries={over} props={{}} />
        <FeatureMenu v={v} />
      </div>
    );
  }
  /** What has a key, and what the field and the chat know by themselves. */
  const KEYS: Array<[string, string]> = [
    ['Send', 'Enter'],
    ['Send now, while the agent works', shortcut('↵')],
    ['New line', 'Shift+Enter'],
    ['Stop the answer', 'Esc'],
    ['Commands', '/'],
    ['Files of the project', '@'],
    ['Run a command in the terminal', '!'],
  ];
  function Shortcuts() {
    const isOpen = useLive(showsKeys);
    const commands = [...useLive(v.read(Command)).values()];
    const actions = [...useLive(v.read(TopAction)).values()];
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
      if (!isOpen) return;
      const before = document.activeElement;
      box.current!.focus();
      const onKey = (e: globalThis.KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        showsKeys.set(false);
      };
      window.addEventListener('keydown', onKey, true);
      return () => {
        window.removeEventListener('keydown', onKey, true);
        if (before instanceof HTMLElement) before.focus();
      };
    }, [isOpen]);
    if (!isOpen) return null;
    const all = [...KEYS, ...[...actions, ...commands].flatMap(({ value }): Array<[string, string]> => (value.keys ? [[value.title, value.keys]] : []))];
    return (
      <div className="desk-keys-back" onMouseDown={(e) => e.target === e.currentTarget && showsKeys.set(false)}>
        <div ref={box} className="desk-keys" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" tabIndex={-1}>
          <header><h2>Keyboard shortcuts</h2><button type="button" className="desk-icon" aria-label="Close" title="Close (Esc)" onClick={() => showsKeys.set(false)}><X size={15} /></button></header>
          <dl>{all.map(([title, keys]) => <div key={title}><dt>{title}</dt><dd><kbd>{keys}</kbd></dd></div>)}</dl>
        </div>
      </div>
    );
  }
  v.add(OverWindow, Shortcuts);
  v.add(Root, Window);
});
