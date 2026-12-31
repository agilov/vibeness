import { Button } from '@vibeness/ui';
import { Plus, Quote, RotateCw, SquareTerminal, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { cell, Command, derived, feature, hostOf, Panel, Shell, useLive, withChip } from '@vibeness/sdk/window/internal';
import { openScreen } from '@vibeness/terminal';
import type { OpenShell, Place, Ran, Said } from './types.ts';
import './terminal.css';

const MAC = /^Mac/.test(navigator.platform);

export default feature((v) => {
  const OWN = 'terminal.panel';
  const isOpen = () => v.app.panel.get() === OWN;
  const hide = () => isOpen() && v.app.panel.set(null);
  /** The shell that is shown, by profile and host. */
  const front = v.kept<Record<string, string>>('front', {}, { own: true });
  const told = v.live<OpenShell[]>('shells');
  // They may be those of another computer, and only texts can be shown.
  const shells = derived(() => {
    const all: unknown = told.get();
    return Array.isArray(all) ? all.filter((s): s is OpenShell => [s?.id, s?.folder, s?.command ?? '', s?.ended ?? ''].every((text) => typeof text === 'string')) : undefined;
  });
  const placeOf = (profile: string, host: string | null) => (host === null ? profile : `${host}/${profile}`);
  let size = { cols: 100, rows: 16 };

  /** The next screen takes the keyboard, because the user has asked for it and not only loaded the window again. */
  let takesKeys = false;
  const wishes = cell(0);
  const takeKeys = () => {
    takesKeys = true;
    wishes.set(wishes.get() + 1);
  };
  /** Who had the keyboard before. */
  let before: { element: Element | null; at?: Range } = { element: null };
  let was = isOpen();
  v.onStop(v.app.panel.subscribe(() => {
    if (was === isOpen()) return;
    was = isOpen();
    if (was) {
      const chosen = getSelection();
      before = { element: document.activeElement, at: chosen?.rangeCount ? chosen.getRangeAt(0) : undefined };
      takeKeys();
    } else if (document.activeElement?.closest('.term') && before.element instanceof HTMLElement) {
      before.element.focus();
      // The composer would begin at its start again.
      if (before.element.isContentEditable && before.at) getSelection()?.setBaseAndExtent(before.at.startContainer, before.at.startOffset, before.at.endContainer, before.at.endOffset);
    }
  }));

  const place = (): Place => {
    const here = v.app.here.get();
    // On a page, the window is at this computer, whatever the chat behind it.
    const chat = v.chats.list.get().find((c) => c.id === v.app.chat.get() && hostOf(c.id) === here);
    if (here !== null) return { folder: chat?.folder ?? v.app.folder.get(), ...size };
    const profile = v.profiles.get().find((p) => p.id === v.app.profile.get());
    return { folder: chat?.folder ?? profile?.folder ?? v.app.folder.get(), ...size };
  };
  const show = (id: string) => {
    front.set({ ...front.get(), [placeOf(v.app.profile.get(), v.app.here.get())]: id });
    takeKeys();
  };

  let nth = 0;
  /** One request at a time: two at once may overtake each other and swap the letters. */
  const typing = (id: string, at: string | null) => {
    let waiting = '';
    let busy = false;
    return async (text: string) => {
      waiting += text;
      if (busy) return;
      busy = true;
      while (waiting) {
        const next = waiting;
        waiting = '';
        nth = Math.max(nth + 1, Date.now() * 1000);
        // The core may be on its way back. It may also have written this already, and the number keeps it from doing so twice.
        for (let tries = 0; tries < 20; tries++) {
          if (await v.call('write', { id, text: next, nth }, at).then(() => true, () => false)) break;
          await new Promise((r) => setTimeout(r, 200));
        }
      }
      busy = false;
    };
  };

  /** What is selected on the screen that is shown. */
  const selected = cell('');
  const quote = () => {
    const text = selected.get().slice(0, 20_000);
    const words = text.replace(/\s+/g, ' ').trim();
    const own = v.app.draftOf(v.app.chat.get());
    own.set(withChip(own.get(), { kind: 'note', name: `Terminal: ${words.length > 24 ? `${words.slice(0, 23)}…` : words}`, text: `From the terminal of the user:\n${text}` }));
  };

  function Screen({ id }: { id: string }) {
    const host = useRef<HTMLDivElement>(null);
    const focus = useRef(() => {});
    useEffect(() => {
      let last = 0;
      let seen = Infinity;
      // A program may have asked the terminal something. What was answered once must not be typed into the shell again.
      let answers = false;
      const at = v.app.here.get();
      const type = typing(id, at);
      const screen = openScreen(host.current!, {
        onText: (text) => void (answers && type(text)),
        onSize: (cols, rows) => {
          size = { cols, rows };
          void v.call('resize', { id, cols, rows }, at).catch(() => {});
        },
      });
      const stop = v.follow<Said>('said', () => ({ id, after: last }), (said) => {
        if (typeof said !== 'object' || said === null) return;
        if ('seen' in said) seen = Number(said.seen);
        else if (said.seq > last && ['string', 'undefined'].includes(typeof said.line)) {
          last = said.seq;
          screen.write(said.line ?? `\r\n\x1b[90m[${said.gone}]\x1b[0m\x1b[?25l`);
        }
        if (!answers && last >= seen) screen.write('', () => (answers = true));
      });
      screen.onSelect(() => selected.set(screen.selected()));
      focus.current = screen.focus;
      return () => {
        stop();
        selected.set('');
        screen.close();
      };
    }, [id]);
    const wish = useLive(wishes);
    useEffect(() => {
      if (takesKeys) focus.current();
      takesKeys = false;
    }, [id, wish]);
    return <div className="term-screen" ref={host} />;
  }

  function View() {
    const profile = useLive(v.app.profile);
    const here = useLive(v.app.here);
    const at = placeOf(profile, here);
    const host = useLive(v.base.hosts).find((h) => h.id === here);
    const connected = useLive(v.connected) && (here === null || host?.state === 'online');
    const all = useLive(shells) ?? [];
    const chosen = useLive(front)[at];
    const hasSelected = useLive(selected).trim() !== '';
    const [error, setError] = useState<string | null>(null);
    const current = all.find((s) => s.id === chosen) ?? all.at(-1);
    const attempt = (work: Promise<unknown>) => void work.then(() => setError(null), (e: Error) => setError(e.message));
    useEffect(() => {
      if (connected) attempt(v.call('first', place()));
    }, [at, connected]);
    const close = async (id: string) => {
      const isLast = all.every((s) => s.id === id);
      await v.call('close', { id });
      if (isLast) hide();
      else if (id === current?.id) takeKeys();
    };
    return (
      <div className="term">
        <header>
          <div className="term-tabs" role="tablist" aria-label="Shells">
            {all.map((s) => {
              const name = s.command ?? (s.folder.split(/[\\/]/).filter(Boolean).at(-1) || s.folder);
              return (
                <div key={s.id} className="term-tab" role="presentation" data-current={s === current}>
                  <button role="tab" aria-selected={s === current} title={s.folder} onClick={() => show(s.id)}>
                    <span>{name}</span>
                    {s.ended !== undefined && <em>ended</em>}
                  </button>
                  <button aria-label={`Close ${name}`} onClick={() => attempt(close(s.id))}><X size={11} /></button>
                </div>
              );
            })}
          </div>
          {hasSelected && <Button size="sm" variant="ghost" onMouseDown={(e) => e.preventDefault()} onClick={quote}><Quote size={12} /> Quote</Button>}
          {current?.ended !== undefined && (
            <Button size="sm" variant="ghost" onClick={() => attempt(v.call<string>('restart', { id: current.id, ...size }).then(show))}><RotateCw size={12} /> Restart</Button>
          )}
          <Button size="icon" variant="ghost" aria-label="New shell" onClick={() => attempt(v.call<string>('open', place()).then(show))}><Plus size={13} /></Button>
          <Button size="icon" variant="ghost" aria-label="Hide the terminal" onClick={hide}><X size={13} /></Button>
        </header>
        {error && <p role="alert">{error}</p>}
        {here !== null && !connected && <p role="status">{host?.name ?? 'The host'} is not connected. Its shells go on, and come back with it.</p>}
        {current && <Screen key={current.id} id={current.id} />}
      </div>
    );
  }

  v.add(Panel, { title: 'Terminal', icon: SquareTerminal, keys: MAC ? '⌘J' : 'Ctrl+J', fills: true, render: View }, { name: 'panel', order: 1 });
  const toggle = () => v.app.panel.set(isOpen() ? null : OWN);
  v.add(Command, { title: 'Show or hide the terminal', keys: MAC ? '⌘J' : 'Ctrl+J', run: toggle }, { name: 'toggle' });

  /** Resolves with its id when it is over. */
  const inShell = async (command: string, login?: string): Promise<string> => {
    const id = await v.call<string>('open', { ...place(), command, login });
    show(id);
    v.app.panel.set(OWN);
    const own = derived(() => shells.get()?.find((s) => s.id === id));
    await new Promise<void>((resolve) => {
      // The answer may be faster than the news of the shell.
      let known = false;
      const look = () => {
        const shell = own.get();
        known ||= shell !== undefined;
        if (!known || (shell && shell.ended === undefined)) return;
        stop();
        resolve();
      };
      const stop = own.subscribe(look);
      v.onStop(() => (stop(), resolve()));
      look();
    });
    return id;
  };
  v.add(Shell, {
    run: async (command, login) => void (await inShell(command, login)),
    hear: async (command) => {
      const at = v.app.here.get();
      const id = await inShell(command);
      // It may have been closed, and what it said went with it.
      return shells.get()?.some((s) => s.id === id) ? v.call<Ran>('heard', { id }, at) : null;
    },
  });

  // Before the terminal gets it. On a Mac, Ctrl+J belongs to the shell.
  const onKey = (e: KeyboardEvent) => {
    if (e.code !== 'KeyJ' || !(MAC ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) || e.shiftKey || e.altKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) toggle();
  };
  window.addEventListener('keydown', onKey, true);
  v.onStop(() => window.removeEventListener('keydown', onKey, true));
});
