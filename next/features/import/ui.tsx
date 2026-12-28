import { Input } from '@vibeness/ui';
import { Download, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AgentMark, feature, useLive } from '@vibeness/sdk/window';
import { Page } from '@features/desktop';
import type { FoundSession } from './types.ts';
import './import.css';

function when(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} h ago`;
  const day = new Date(at);
  return day.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(day.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}

export default feature((v) => {
  function View() {
    const connected = useLive(v.base.connected);
    const profile = useLive(v.app.profile);
    const agents = useLive(v.base.agents);
    const profiles = useLive(v.base.profiles);
    const [query, setQuery] = useState('');
    const [shown, setShown] = useState<{ of: string; query: string; found: FoundSession[]; more: number; errors: string[] } | null>(null);
    const [opening, setOpening] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
      if (!connected) return;
      let late = false;
      const timer = setTimeout(() => {
        v.call<Omit<NonNullable<typeof shown>, 'of' | 'query'>>('sessions', { query }).then((all) => late || setShown({ of: profile, query: query.trim(), ...all }), (e: Error) => late || setError(e.message));
      }, query ? 150 : 0);
      return () => {
        late = true;
        clearTimeout(timer);
      };
    }, [query, profile, connected]);
    const open = async ({ agent, id }: FoundSession) => {
      setOpening(id);
      setError(null);
      try {
        const chat = await v.call<string>('open', { agent, id });
        v.app.subagent.set(null);
        v.app.chat.set(chat);
        v.app.page.set(null);
      } catch (e) {
        setError((e as Error).message);
        setOpening(null);
      }
    };
    const now = shown?.of === profile ? shown : null;
    return (
      <div className="imp">
        <h1>Import chats</h1>
        <p>Opens a copy of a chat you had in the program of an agent{profiles.length > 1 && <>, with the login of <strong>{profiles.find((p) => p.id === profile)?.name}</strong></>}. The original stays as it is.</p>
        <div className="imp-search">
          <Search size={14} />
          <Input type="search" aria-label="Search chats" placeholder="Search titles and folders" spellCheck={false} value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        {[...(error ? [error] : []), ...(now?.errors ?? [])].map((text) => <p key={text} role="alert">{text}</p>)}
        {!now && !error && <p role="status">Looking for chats…</p>}
        {now && now.found.length === 0 && <p>{now.query ? `Nothing found for “${now.query}”.` : 'No chats that are not here already.'}</p>}
        {now && now.found.length > 0 && (
          <ul className="imp-list" aria-label={now.query ? 'Found chats' : 'Recent chats'}>
            {now.found.map((s) => {
              const agent = agents.find((a) => a.id === s.agent);
              return (
                <li key={`${s.agent} ${s.id}`}>
                  <button type="button" disabled={opening !== null} onClick={() => void open(s)}>
                    {agent && <AgentMark agent={agent} size={14} />}
                    <span className="imp-title">{s.title}</span>
                    <span className="imp-count">{s.chat && 'Is here · '}<span title={s.folder}>{s.folder.split(/[\\/]/).filter(Boolean).at(-1)}</span> · {when(s.at)}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {now && now.more > 0 && <p>{now.more} more. Search for them.</p>}
      </div>
    );
  }
  v.add(Page, { title: 'Import chats', icon: Download, render: View }, { name: 'page', order: 3 });
});
