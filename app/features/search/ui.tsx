import { MessageSquare, Search, SquareChevronRight } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Found } from '@vibeness/sdk/internal';
import { AgentMark, cell, Command, feature, hostOf, isShortcut, MentionSource, shortcut, TopAction, useLive } from '@vibeness/sdk/window/internal';
import { OverWindow } from '@vibeness/sdk/window/preview';
import './search.css';

const RECENT = 8;

/** Marks the words that were looked for, in any form: the end of a longer word may differ. */
function Marked({ text, query }: { text: string; query: string }) {
  const words = (query.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 1);
  if (words.length === 0) return text;
  const stems = words.map((w) => (w.length > 5 ? w.slice(0, -2) : w).replace(/[её]/gi, '[её]'));
  const pattern = new RegExp(`((?<![\\p{L}\\p{N}])(?:${stems.join('|')})[\\p{L}\\p{N}]*)`, 'giu');
  return text.split(pattern).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}

interface Item {
  key: string;
  title: string;
  icon: ReactNode;
  excerpt?: string;
  meta?: string;
  run: (() => void) | null;
}

export default feature((v) => {
  const isOpen = cell(false);
  const close = () => isOpen.set(false);
  const toggle = () => isOpen.set(!isOpen.get());

  function Dialog() {
    const [query, setQuery] = useState('');
    const [chosen, setChosen] = useState(0);
    const [answer, setAnswer] = useState<{ query: string; found: Found[]; failed?: true }>({ query: '', found: [] });
    const wanted = query.trim();
    const chats = useLive(v.chats.list);
    const agents = useLive(v.agents);
    const hosts = useLive(v.base.hosts);
    const commands = [...useLive(v.read(Command)).values()];
    const list = useRef<HTMLDivElement>(null);
    // Taken while drawing: afterwards the field has the keyboard already.
    const [before] = useState(() => document.activeElement);
    useEffect(() => () => {
      if (before instanceof HTMLElement && (!document.activeElement || document.activeElement === document.body)) before.focus();
    }, [before]);
    useEffect(() => {
      if (!wanted) return;
      let late = false;
      const timer = setTimeout(() => void v.call<Found[]>('find', { query: wanted }).then((found) => late || setAnswer({ query: wanted, found }), () => late || setAnswer({ query: wanted, found: [], failed: true })), 60);
      return () => {
        late = true;
        clearTimeout(timer);
      };
    }, [wanted]);

    const open = (chat: string, message?: number) => () => {
      close();
      v.app.found.set(message ? { chat, message } : null);
      v.app.page.set(null);
      v.app.subagent.set(null);
      v.app.chat.set(chat);
    };
    const ofChat = (id: string, title: string, excerpt?: string, message?: number): Item => {
      const chat = chats.find((c) => c.id === id);
      const agent = agents.find((a) => a.id === chat?.agent);
      const meta = chat && [hosts.find((h) => h.id === hostOf(id))?.name, chat.folder.split(/[\\/]/).filter(Boolean).at(-1), new Date(chat.at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })].filter(Boolean).join(' · ');
      return { key: `chat ${id}`, title, excerpt, meta, icon: agent ? <AgentMark agent={agent} size={14} /> : <MessageSquare size={14} />, run: open(id, message) };
    };
    const sections: Array<{ title: string; items: Item[] }> = [];
    if (!wanted) sections.push({ title: 'Recent chats', items: chats.slice(0, RECENT).map((c) => ofChat(c.id, c.title)) });
    else {
      const { found } = answer;
      sections.push(
        {
          title: 'Commands',
          items: commands.filter((c) => c.value.title.toLowerCase().includes(wanted.toLowerCase())).map((c) => ({ key: c.key, title: c.value.title, meta: c.value.keys, icon: <SquareChevronRight size={14} />, run: () => { close(); v.app.page.set(null); c.value.run(); } })),
        },
        { title: 'Chats', items: found.filter((f) => f.chat).map((f) => ofChat(f.chat!, f.title, f.detail || undefined, f.message)) },
        { title: 'More', items: found.filter((f) => !f.chat).map((f, i) => ({ key: `more ${i}`, title: f.title, meta: f.detail, icon: <Search size={14} />, run: null })) },
      );
    }
    const shown = sections.filter((s) => s.items.length > 0);
    const items = shown.flatMap((s) => s.items).filter((i) => i.run);
    const at = Math.min(chosen, Math.max(0, items.length - 1));
    const current = items[at];
    // What is there was found for other words. Whoever is faster than the search means what it will find.
    const isStale = wanted !== '' && answer.query !== wanted;
    const [goes, setGoes] = useState(false);
    useEffect(() => {
      if (!goes || isStale) return;
      setGoes(false);
      current?.run?.();
    }, [goes, isStale, current]);
    useEffect(() => {
      list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
    }, [current?.key]);

    return (
      <div className="search-back" onMouseDown={(e) => e.target === e.currentTarget && close()}>
        <div
          className="search" role="dialog" aria-modal="true" aria-label="Search"
          onKeyDown={(e) => {
            const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
            if (e.nativeEvent.isComposing) return;
            if (step && items.length > 0) setChosen((at + step + items.length) % items.length);
            else if (e.key === 'Enter') setGoes(true);
            else if (e.key === 'Escape') close();
            // There is one field, and nothing else to go to.
            else if (e.key !== 'Tab') return;
            e.preventDefault();
          }}
        >
          <div className="search-field">
            <Search size={16} />
            <input
              autoFocus role="combobox" aria-expanded aria-controls="search-results" aria-activedescendant={current && `search ${current.key}`} aria-label="Search" placeholder="Search chats, notes and commands" spellCheck={false}
              value={query} onChange={(e) => { setQuery(e.target.value); setChosen(0); setGoes(false); }}
            />
          </div>
          <div className="search-results" id="search-results" role="listbox" aria-label="Results" ref={list}>
            {shown.map((section) => (
              <div key={section.title} role="group" aria-label={section.title}>
                <h3>{section.title}</h3>
                {section.items.map((item) => (
                  <div
                    key={item.key} id={`search ${item.key}`} className="search-item" role="option" aria-selected={item === current} aria-disabled={!item.run}
                    onMouseMove={() => item.run && item !== current && setChosen(items.indexOf(item))} onClick={() => item.run?.()}
                  >
                    {item.icon}
                    <span className="search-text">
                      <span className="search-title"><Marked text={item.title} query={wanted} /></span>
                      {item.excerpt && <span className="search-excerpt"><Marked text={item.excerpt} query={wanted} /></span>}
                    </span>
                    {item.meta && <span className="search-meta">{item.meta}</span>}
                  </div>
                ))}
              </div>
            ))}
            {shown.length === 0 && (!wanted || answer.query === wanted) && <p>{answer.failed && wanted ? 'The search does not work at the moment. Try again.' : wanted ? `Nothing found for “${wanted}”.` : 'No chats yet.'}</p>}
          </div>
        </div>
      </div>
    );
  }

  v.add(OverWindow, () => (useLive(isOpen) ? <Dialog /> : null));
  const dayOf = (at: number) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  v.add(MentionSource, {
    // On the computer of the window, wherever the chat on screen is.
    find: async (query) => (await v.call<Array<{ chat: string; title: string; at: number }>>('name', { query, except: v.app.chat.get() }, null)).map((c) => ({ key: c.chat, title: c.title, detail: `Chat, ${dayOf(c.at)}` })),
    take: async (chat) => ({ kind: 'note', ...(await v.call<{ name: string; text: string }>('quote', { chat }, null)) }),
  });
  v.add(TopAction, { title: 'Search', icon: Search, keys: shortcut('k'), run: toggle }, { name: 'search' });
  const onKey = (e: KeyboardEvent) => {
    if (!isShortcut(e, 'k')) return;
    e.preventDefault();
    toggle();
  };
  window.addEventListener('keydown', onKey);
  v.onStop(() => window.removeEventListener('keydown', onKey));
});
