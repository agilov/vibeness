import { Input } from '@vibeness/ui';
import { Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Command, feature, useLive } from '@vibeness/sdk/window';
import { Page } from '@features/desktop';
import type { Found } from './api.ts';
import './search.css';

export default feature((v) => {
  function View() {
    const [query, setQuery] = useState('');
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
    return (
      <div className="search">
        <Input autoFocus aria-label="Search" placeholder="Search chats, tasks, commands" value={query} onChange={(e) => setQuery(e.target.value)} />
        <ul>
          {commands.map((c) => (
            <li key={c.key}><button onClick={c.value.run}><b>{c.value.title}</b><span>Command {c.value.keys}</span></button></li>
          ))}
          {found.map((f, i) => (
            <li key={i}><button disabled={!f.chat} onClick={() => open(f.chat!)}><b>{f.title}</b><span>{f.detail}</span></button></li>
          ))}
        </ul>
        {query && commands.length + found.length === 0 && <p>Nothing found.</p>}
      </div>
    );
  }
  v.add(Page, { title: 'Search', icon: Search, render: View }, { name: 'page', order: -1 });
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'k' || !(e.metaKey || e.ctrlKey)) return;
    e.preventDefault();
    v.app.page.set('search.page');
  };
  window.addEventListener('keydown', onKey);
  v.onStop(() => window.removeEventListener('keydown', onKey));
  v.onStop(() => v.app.page.get() === 'search.page' && v.app.page.set(null));
});
