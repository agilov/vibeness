import { Input } from '@vibeness/ui';
import { Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Command, feature, isShortcut, useLive } from '@vibeness/sdk/window';
import { Page } from '@features/desktop';
import type { Found } from './api.ts';
import './search.css';

export default feature((v) => {
  function View() {
    const [query, setQuery] = useState('');
    const [chosen, setChosen] = useState(0);
    const [found, setFound] = useState<Found[]>([]);
    const commands = [...useLive(v.read(Command)).values()].filter((c) => query && c.value.title.toLowerCase().includes(query.toLowerCase()));
    useEffect(() => {
      let late = false;
      void v.call<Found[]>('find', { query }).then((all) => late || setFound(all), () => {});
      return () => void (late = true);
    }, [query]);
    const open = (chat: string) => {
      v.app.page.set(null);
      v.app.chat.set(chat);
    };
    const all = [
      ...commands.map((c) => ({ key: c.key, title: c.value.title, detail: `Command ${c.value.keys ?? ''}`, run: () => { v.app.page.set(null); c.value.run(); } })),
      ...found.map((f, i) => ({ key: String(i), title: f.title, detail: f.detail, run: f.chat ? () => open(f.chat!) : null })),
    ];
    const at = Math.min(chosen, Math.max(0, all.length - 1));
    const list = useRef<HTMLUListElement>(null);
    useEffect(() => {
      list.current?.querySelector('[data-chosen=true]')?.scrollIntoView({ block: 'nearest' });
    }, [at, all.length]);
    return (
      <div className="search">
        <Input
          autoFocus
          aria-label="Search"
          placeholder="Search chats, tasks, commands"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setChosen(0); }}
          onKeyDown={(e) => {
            const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
            if (e.nativeEvent.isComposing || all.length === 0 || (!step && e.key !== 'Enter')) return;
            e.preventDefault();
            if (step) setChosen((at + step + all.length) % all.length);
            else all[at]!.run?.();
          }}
        />
        <ul ref={list}>
          {all.map((one, i) => (
            <li key={one.key}><button data-chosen={i === at} disabled={!one.run} onMouseMove={() => i !== at && setChosen(i)} onClick={() => one.run!()}><b>{one.title}</b><span>{one.detail}</span></button></li>
          ))}
        </ul>
        {query && all.length === 0 && <p>Nothing found.</p>}
      </div>
    );
  }
  v.add(Page, { title: 'Search', icon: Search, render: View }, { name: 'page', order: -1 });
  const onKey = (e: KeyboardEvent) => {
    if (!isShortcut(e, 'k')) return;
    e.preventDefault();
    v.app.page.set(v.app.page.get() === 'search.page' ? null : 'search.page');
  };
  window.addEventListener('keydown', onKey);
  v.onStop(() => window.removeEventListener('keydown', onKey));
  v.onStop(() => v.app.page.get() === 'search.page' && v.app.page.set(null));
});
