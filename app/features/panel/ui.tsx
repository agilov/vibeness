import { Button, setAppearance } from '@vibeness/ui';
import { Check, Minus, PanelLeft, PanelRight, PictureInPicture2, Plus, X } from 'lucide-react';
import type { PointerEvent } from 'react';
import { AboveComposer, All, cell, Composer, feature, Feed, isShortcut, NO_CHAT, One, shortcut, statusOf, useLive, usePopover, type Chat, type ChatSummary, type Dock, type ShellState, type ToPage, type ToPanel } from '@vibeness/sdk/window/internal';
import { OverPanel, Root } from '@vibeness/sdk/window/preview';
import { Chats } from './chats.tsx';
import { First, TypeThis } from './first.tsx';
import './panel.css';

const DOCKS: Array<{ dock: Dock; title: string; icon: typeof PanelLeft }> = [
  { dock: 'float', title: 'Floating window', icon: PictureInPicture2 },
  { dock: 'left', title: 'Dock left', icon: PanelLeft },
  { dock: 'right', title: 'Dock right', icon: PanelRight },
];

export default feature((v) => {
  /** How the page shows the panel. Null until its script has said so; without it, there is nothing to press. */
  const shell = cell<ShellState | null>(null);
  const tell = (message: ToPage) => window.parent.postMessage({ vibeness: message }, location.origin);
  const listen = <E extends keyof WindowEventMap>(name: E, on: (event: WindowEventMap[E]) => void) => {
    window.addEventListener(name, on);
    v.onStop(() => window.removeEventListener(name, on));
  };
  listen('message', ({ origin, source, data }) => {
    if (origin !== location.origin || source !== window.parent || source === window) return;
    const message = data?.vibeness as ToPanel | undefined;
    if (message && 'shell' in message) shell.set(message.shell);
  });
  tell({ hello: true });

  const isWorking = () => ['working', 'asks'].includes(v.chats.list.get().find((c) => c.id === v.app.chat.get())?.status ?? '');
  listen('keydown', (e) => {
    // The page does not hear the keys that are pressed in here.
    const folds = isShortcut(e, '.') || (e.key === 'Escape' && !e.defaultPrevented && !v.app.subagent.get() && !isWorking());
    // Then it stops the answer (features/composer).
    if (!folds || !shell.get()) return;
    e.preventDefault();
    tell({ shell: 'fold' });
  });

  // As the computer. There are no settings here.
  const light = window.matchMedia('(prefers-color-scheme: light)');
  const paint = () => setAppearance({ mode: light.matches ? 'light' : 'dark' });
  paint();
  light.addEventListener('change', paint);
  v.onStop(() => light.removeEventListener('change', paint));

  /** Who answers new chats is a habit of the person, and stays in this browser. */
  const usual = v.kept<{ agent?: string; wants: Record<string, string> }>('start', { wants: {} });
  const takeUsual = () => {
    const { agent: id, wants } = usual.get();
    const agent = v.agents.get().find((a) => a.id === id);
    if (!agent || v.app.start.get().agent !== undefined) return;
    // Another project may be with another account, and what it does not offer cannot be chosen.
    v.app.start.set({ agent: id, wants: Object.fromEntries(Object.entries(wants).filter(([option, value]) => agent.options.some((o) => o.id === option && o.choices.some((c) => c.id === value)))) });
  };
  takeUsual();
  v.onStop(v.agents.subscribe(takeUsual));
  v.onStop(v.app.start.subscribe(() => usual.set(v.app.start.get())));

  /** Removed a moment ago. */
  const gone = cell<{ chat: string; title: string } | null>(null);
  /** What did not go, and what would go if the user insists. */
  const problem = cell<{ text: string; insist?(): void } | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  v.onStop(() => clearTimeout(timer));
  const attempt = (work: Promise<unknown>) => {
    problem.set(null);
    return work.catch((error: Error) => problem.set({ text: error.message }));
  };
  const remove = (chat: ChatSummary, sure = false): Promise<unknown> => {
    const { id, title } = chat;
    return attempt(
      v.base.call<{ removed: boolean; verdict: string; reasons: string[] }>('chats.remove', { chat: id, sure }).then(({ removed, verdict, reasons }) => {
        if (!removed) return problem.set({ text: reasons.join(' '), ...(verdict === 'ask' && { insist: () => void remove(chat, true) }) });
        if (v.app.chat.get() === id) v.app.chat.set(null);
        gone.set({ chat: id, title });
        clearTimeout(timer);
        timer = setTimeout(() => gone.set(null), 12_000);
      }),
    );
  };
  const undo = ({ chat }: { chat: string }) => {
    gone.set(null);
    void attempt(v.base.call('chats.restore', { chat }).then(() => v.app.chat.set(chat)));
  };

  function News() {
    const was = useLive(gone);
    const wrong = useLive(problem);
    if (wrong) return <div className="pan-news" role="alert"><span>{wrong.text}</span>{wrong.insist && <Button size="sm" variant="destructive" onClick={wrong.insist}>Remove</Button>}<Button size="sm" variant="ghost" onClick={() => problem.set(null)}>{wrong.insist ? 'Keep' : 'OK'}</Button></div>;
    return was && <div className="pan-news" role="status"><span>Removed “{was.title}”</span><Button size="sm" variant="ghost" onClick={() => undo(was)}>Undo</Button></div>;
  }

  function Docks({ now }: { now: Dock }) {
    const { ref, isOpen, setOpen, close } = usePopover();
    const { icon: Icon } = DOCKS.find((d) => d.dock === now)!;
    return (
      <div className="pan-docks" ref={ref}>
        <button type="button" className="pan-icon" aria-label="Layout" title="Layout" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}><Icon size={14} /></button>
        {isOpen && (
          <div className="pan-menu" role="menu" aria-label="Layout">
            {DOCKS.map(({ dock, title, icon: I }) => (
              <button key={dock} type="button" role="menuitemradio" aria-checked={dock === now} onClick={() => { close(); tell({ shell: { dock } }); }}><I size={14} /> <span>{title}</span>{dock === now && <Check size={12} />}</button>
            ))}
          </div>
        )}
      </div>
    );
  }

  function Header({ chats, open }: { chats: ChatSummary[]; open: string | null }) {
    const state = useLive(shell);
    const connected = useLive(v.connected);
    // Whatever is not a button moves the window.
    const isEmpty = (e: { target: EventTarget }) => !(e.target as Element).closest('button, a, input, [role=menu]');
    const grab = (e: PointerEvent) => {
      if (e.button === 0 && isEmpty(e) && state?.dock === 'float') tell({ drag: { x: e.screenX, y: e.screenY } });
    };
    return (
      <header className="pan-head" data-moves={state?.dock === 'float'} style={{ paddingLeft: 10 + (state?.clear?.left ?? 0), paddingRight: 8 + (state?.clear?.right ?? 0) }} onPointerDown={grab} onDoubleClick={(e) => isEmpty(e) && state && tell({ shell: 'fold' })}>
        <img src="assets/logo.svg" alt="" width={19} height={19} draggable={false} />
        <Chats v={v} chats={chats} open={open} onOpen={(id) => v.app.chat.set(id)} onRename={(chat, title) => void attempt(v.base.call('chats.rename', { chat, title }))} onRemove={(chat) => void remove(chat)} />
        {!connected && <em role="status">Connecting…</em>}
        <span className="pan-space" />
        {open !== null && <button type="button" className="pan-icon" aria-label="New chat" title="New chat" onClick={() => v.app.chat.set(null)}><Plus size={15} /></button>}
        {state && (
          <>
            <Docks now={state.dock} />
            <button type="button" className="pan-icon" aria-label="Minimize" title={`Minimize (${shortcut('.')})`} onClick={() => tell({ shell: 'fold' })}><Minus size={15} /></button>
            {state.dock === 'float' && <button type="button" className="pan-icon" aria-label="Hide" title="Hide" onClick={() => tell({ shell: 'hide' })}><X size={14} /></button>}
          </>
        )}
      </header>
    );
  }

  const none = cell(NO_CHAT);
  function View() {
    const chosen = useLive(v.app.chat);
    const chats = useLive(v.chats.list);
    // One that was removed or moved elsewhere is not there any more.
    const id = chats.some((c) => c.id === chosen) ? chosen : null;
    const chat = useLive(id ? v.chats.live(id) : none);
    const agents = useLive(v.agents);
    const start = useLive(v.app.start);
    const feed = useLive(v.read(Feed));
    const composer = useLive(v.read(Composer));
    const over = useLive(v.read(OverPanel));
    // One without any login, such as that of the project, is ready as it is.
    const isFirst = !id && chats.length === 0 && start.agent === undefined && agents.length > 0 && !agents.some((a) => !a.missing && !a.signIn);
    return (
      <div className="pan" data-empty={!id}>
        <Header chats={chats} open={id} />
        <div className="pan-body">
          {isFirst ? (
            <First v={v} agents={agents} onChoose={(agent) => v.app.start.set({ agent, wants: {} })} />
          ) : (
            <>
              {id ? <One entry={feed} props={{ chat }} /> : <h1>What’s up next?</h1>}
              <One entry={composer} props={{ chat: id ? chat : null }} />
            </>
          )}
          <All entries={over} props={{}} />
          <News />
        </div>
      </div>
    );
  }
  v.add(Root, View);

  /** An agent says in its own words that nobody is signed in. Here nobody can do more than say how. */
  function SignIn({ chat }: { chat: Chat | null }) {
    const agents = useLive(v.agents);
    const error = chat && statusOf(chat) === 'failed' ? (chat.messages.at(-1)?.error ?? '') : '';
    const agent = agents.find((a) => a.id === chat?.agent);
    if (!agent?.signIn || !/\bauth|log(ged)? ?in\b|login|sign(ed)? ?in|unauthori[sz]ed|\b401\b/i.test(error)) return null;
    return <div className="pan-sign" role="note">To sign in to {agent.title}, type this in a terminal, and send the message again: <TypeThis text={agent.signIn} /></div>;
  }
  v.add(AboveComposer, SignIn, { order: 20 });
});
