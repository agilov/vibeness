import { Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ImportableChat, ThreadSummary } from '../../server/types';
import { hostApiFetch } from '../api';
import { HarnessTileGlyph } from './HarnessesPage';
import { Input } from '@vibeness/ui/primitives';

export interface ImportPageProps {
  /** Machines that can be reached. */
  hosts: Array<{ id: string; name: string }>;
  onOpen: (hostId: string, threadId: string, threads: ThreadSummary[]) => void;
}

type Row = ImportableChat & { hostId: string; hostName: string };

const RECENT = 10;

function ago(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} h ago`;
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** The last chats of the harnesses, and a search over all of them. A click opens one in Vibeness. */
export function ImportPage({ hosts, onOpen }: ImportPageProps) {
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState<{ query: string; rows: Row[] } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The list of hosts is a new array on every render of the app.
  const hostsKey = JSON.stringify(hosts);

  useEffect(() => {
    let stale = false;
    const all = JSON.parse(hostsKey) as ImportPageProps['hosts'];
    const load = async () => {
      const lists = await Promise.allSettled(
        all.map(async ({ id, name }) => {
          const res = await hostApiFetch(id, `/cli-sessions/find?q=${encodeURIComponent(query)}`);
          const data = (await res.json()) as { chats?: ImportableChat[]; error?: string };
          if (!res.ok || !data.chats) throw new Error(data.error ?? 'Could not read the chats');
          return data.chats.map((chat): Row => ({ ...chat, hostId: id, hostName: name }));
        }),
      );
      if (stale) return;
      const rows = lists.flatMap((l) => (l.status === 'fulfilled' ? l.value : []));
      const failed = lists.flatMap((l, i) => (l.status === 'rejected' ? [all[i].name] : []));
      // Several machines: the newest first. A search keeps its own order, the best first.
      if (!query.trim()) rows.sort((a, b) => b.updatedAt - a.updatedAt).splice(RECENT);
      setShown({ query: query.trim(), rows });
      setError(failed.length > 0 ? `Could not read the chats of ${failed.join(', ')}` : null);
    };
    const timer = setTimeout(() => void load(), query ? 150 : 0);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [query, hostsKey]);

  const open = async (row: Row) => {
    setOpening(row.filePath);
    setError(null);
    try {
      const res = await hostApiFetch(row.hostId, '/cli-sessions/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ providerId: row.providerId, filePath: row.filePath }] }),
      });
      const data = (await res.json()) as { threads?: ThreadSummary[]; importedThreadIds?: string[] };
      const threadId = data.importedThreadIds?.[0];
      if (!res.ok || !threadId || !data.threads) throw new Error('Could not open this chat');
      onOpen(row.hostId, threadId, data.threads);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setOpening(null);
    }
  };

  return (
    <div className="vn-hosts-page">
      <div className="vn-hosts-header">
        <div>
          <h2 className="vn-hosts-title">Import chats</h2>
          <p className="vn-hosts-subtitle">Continue a chat from Claude Code, Codex or Pi here.</p>
        </div>
      </div>
      <div className="vn-import-search">
        <Search size={14} />
        <Input
          autoFocus
          type="search"
          aria-label="Search chats"
          placeholder="Search titles, folders and messages"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {error && (
        <p className="vn-import-error" role="alert">
          {error}
        </p>
      )}
      {shown && shown.rows.length === 0 && !error && (
        <p className="vn-import-none">{shown.query ? `Nothing found for “${shown.query}”.` : 'No chats to import.'}</p>
      )}
      {shown && shown.rows.length > 0 && (
        <ul className="vn-import-list" aria-label={shown.query ? 'Found chats' : 'Recent chats'}>
          {shown.rows.map((row) => (
            <li key={`${row.hostId}:${row.filePath}`}>
              <button type="button" className="vn-import-row" disabled={opening !== null} onClick={() => void open(row)}>
                <HarnessTileGlyph id={row.providerId} size={14} />
                <span className="vn-import-text">
                  <span className="vn-import-title">{row.title}</span>
                  {row.excerpt && <span className="vn-import-excerpt">{row.excerpt}</span>}
                </span>
                <span className="vn-import-meta">
                  {row.threadId && 'In sidebar · '}
                  {hosts.length > 1 && `${row.hostName} · `}
                  <span title={row.cwd}>{row.cwd.split('/').filter(Boolean).pop()}</span> · {ago(row.updatedAt)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
