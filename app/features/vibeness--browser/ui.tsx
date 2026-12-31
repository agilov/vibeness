import { Button } from '@vibeness/ui';
import { ExternalLink, Globe, Monitor, RotateCw, Smartphone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { feature, IconButton, LocalServers, Panel, ShowAddress, useDerived, useLive } from '@vibeness/sdk/window/internal';
import { addressOf } from './address.ts';
import type { Look } from './core.ts';
import './browser.css';

/** Chats whose page is remembered, the last ones. */
const MOST = 50;
const AGAIN_MS = 1_500;

export default feature((v) => {
  /** What was shown last beside each chat. */
  const shown = v.kept<Array<{ chat: string; url: string }>>('shown', []);
  const isNarrow = v.kept('narrow', false);
  const chatNow = () => v.app.chat.get() ?? '';
  const show = (url: string) => {
    const chat = chatNow();
    shown.set([{ chat, url }, ...shown.get().filter((s) => s.chat !== chat)].slice(0, MOST));
  };
  const outside = (url: string) => void window.open(url, '_blank', 'noopener');

  function Frame({ url, nth }: { url: string; nth: number }) {
    const [look, setLook] = useState<Look | null>(null);
    const [error, setError] = useState<string | null>(null);
    const narrow = useLive(isNarrow);
    useEffect(() => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      let late = false;
      const ask = () =>
        void v.call<Look>('look', { url }).then((found) => {
          if (late) return;
          setLook(found);
          setError(null);
          // It may be starting just now.
          if (!found.answers) timer = setTimeout(ask, AGAIN_MS);
        }, (e: Error) => late || setError(e.message));
      ask();
      return () => {
        late = true;
        clearTimeout(timer);
      };
    }, [url, nth]);
    if (error) return <p role="alert">{error}</p>;
    if (!look) return null;
    if (!look.answers) return <p role="status">Nothing answers at {url} yet. It is shown as soon as something does.</p>;
    if (new URL(url).origin === location.origin) return <p role="status">This is Vibeness itself.</p>;
    if (look.refuses) return <div className="web-refused"><p role="status">This page does not let itself be shown inside of another one.</p><Button size="sm" variant="outline" onClick={() => outside(url)}>Open it in the browser</Button></div>;
    // It may do what a page does, but not take the place of the window around it.
    return <iframe key={nth} title={`Page at ${url}`} src={url} data-narrow={narrow} sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-downloads" allow="clipboard-read; clipboard-write" />;
  }

  function View() {
    const chat = useLive(v.app.chat) ?? '';
    const url = useLive(shown).find((s) => s.chat === chat)?.url ?? null;
    const servers = useDerived(() => v.read(LocalServers).get().flatMap(({ value }) => value.get()).filter((s) => s.chat === chat), [chat]);
    const narrow = useLive(isNarrow);
    const here = useLive(v.app.here);
    const [text, setText] = useState(url ?? '');
    const [problem, setProblem] = useState<string | null>(null);
    const [nth, setNth] = useState(0);
    useEffect(() => {
      setText(url ?? '');
      setProblem(null);
    }, [url, chat]);
    const go = () => {
      const at = addressOf(text);
      setProblem(at || !text.trim() ? null : 'Only pages of this computer are shown here, such as localhost:3000');
      if (!at) return;
      if (at === url) setNth(nth + 1);
      show(at);
    };
    return (
      <section className="web" aria-label="Browser">
        <form onSubmit={(e) => { e.preventDefault(); go(); }}>
          <IconButton icon={RotateCw} label="Load again" disabled={!url} onClick={() => setNth(nth + 1)} />
          <input aria-label="Address" value={text} placeholder="localhost:3000" spellCheck={false} autoCapitalize="off" autoCorrect="off" onChange={(e) => setText(e.target.value)} onFocus={(e) => e.target.select()} />
          <IconButton icon={narrow ? Monitor : Smartphone} label={narrow ? 'As wide as the panel' : 'As wide as a phone'} disabled={!url} onClick={() => isNarrow.set(!narrow)} />
          <IconButton icon={ExternalLink} label="Open in the browser" disabled={!url} onClick={() => url && outside(url)} />
        </form>
        {problem && <p role="alert">{problem}</p>}
        <div className="web-page">
          {url ? <Frame key={url} url={url} nth={nth} /> : (
            <div className="web-empty">
              <p>{here !== null ? 'This chat is on another computer, whose servers cannot be shown here yet.' : servers.length > 0 ? 'Started in this chat:' : 'When the agent starts a server, it is offered here. Or write its address above.'}</p>
              {servers.map((s) => <button key={s.url} type="button" title={s.title} onClick={() => show(addressOf(s.url)!)}><Globe size={14} /><span>{s.url.replace(/^https?:\/\//, '')}</span><small>{s.title}</small></button>)}
            </div>
          )}
        </div>
      </section>
    );
  }

  v.add(Panel, { title: 'Browser', icon: Globe, fills: true, render: View }, { name: 'panel', order: 3 });
  v.add(ShowAddress, (url) => {
    const at = addressOf(url);
    if (!at) return outside(url);
    show(at);
    v.app.panel.set(`${v.id}.panel`);
  });
});
