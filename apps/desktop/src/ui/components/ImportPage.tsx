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
const TIMEOUT_MS = 20_000;

function ago(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} h ago`;
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

/** Throws with a reason for the user. */
async function readChats({ id, name }: { id: string; name: string }, query: string): Promise<Row[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooLate = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('it did not answer in time.')), TIMEOUT_MS);
  });
  try {
    const res = await Promise.race([hostApiFetch(id, `/cli-sessions/find?q=${encodeURIComponent(query)}`), tooLate]).catch((err) => {
      throw err instanceof TypeError ? new Error('there is no connection to it.') : err;
    });
    if (res.status === 404) throw new Error('its version of Vibeness is too old for this. Update it there.');
    const data = (await res.json().catch(() => ({}))) as { chats?: ImportableChat[]; error?: string };
    if (!res.ok || !data.chats) throw new Error(data.error ?? `it answered with an error (${res.status}).`);
    return data.chats.map((chat) => ({ ...chat, hostId: id, hostName: name }));
  } finally {
    clearTimeout(timer);
  }
}

/** The last chats of the harnesses, and a search over all of them. A click opens a copy in Vibeness. */
export function ImportPage({ hosts, onOpen }: ImportPageProps) {
  const [query, setQuery] = useState('');
  const [shown, setShown] = useState<{ query: string; rows: Row[] } | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The list of hosts is a new array on every render of the app.
  const hostsKey = JSON.stringify(hosts);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const all = JSON.parse(hostsKey) as ImportPageProps['hosts'];
    const load = async () => {
      const lists: Row[][] = all.map(() => []);
      const failures: string[] = [];
      let waiting = all.length;
      await Promise.all(
        all.map(async (host, i) => {
          try {
            lists[i] = await readChats(host, query);
          } catch (err) {
            failures.push(`Could not read the chats of ${host.name}: ${err instanceof Error ? err.message : String(err)}`);
          }
          waiting--;
          const rows = lists.flat();
          // A slow machine does not hold up the others.
          if (signal.aborted || (waiting > 0 && rows.length === 0)) return;
          // Several machines: the newest first. A search keeps its own order, the best first.
          if (!query.trim()) rows.sort((a, b) => b.updatedAt - a.updatedAt).splice(RECENT);
          setShown({ query: query.trim(), rows });
          setError(failures.join('\n') || null);
        }),
      );
    };
    const timer = setTimeout(() => void load(), query ? 150 : 0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [query, hostsKey]);

  const open = async (row: Row, again = false) => {
    setOpening(row.filePath);
    setError(null);
    try {
      const res = await hostApiFetch(row.hostId, '/cli-sessions/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: [{ providerId: row.providerId, filePath: row.filePath, again }] }),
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
          <p className="vn-hosts-subtitle">Opens a copy of a chat from Claude Code, Codex or Pi. The original stays as it is.</p>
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
              <button type="button" className="vn-import-row" disabled={opening !== null || (row.inDevtools && !row.threadId)} onClick={() => void open(row)}>
                <HarnessTileGlyph id={row.providerId} size={14} />
                <span className="vn-import-text">
                  <span className="vn-import-title">{row.title}</span>
                  {row.excerpt && <span className="vn-import-excerpt">{row.excerpt}</span>}
                </span>
                <span className="vn-import-meta">
                  {row.threadId && 'In sidebar · '}
                  {row.inDevtools && <span title="Choose + → Move to Vibeness there to continue it here">In Web DevTools · </span>}
                  {hosts.length > 1 && `${row.hostName} · `}
                  <span title={row.cwd}>{row.cwd.split('/').filter(Boolean).pop()}</span> · {ago(row.updatedAt)}
                </span>
              </button>
              {row.copied && !row.inDevtools && (
                <button
                  type="button"
                  className="vn-import-again"
                  disabled={opening !== null}
                  title="Makes another copy of the chat as it is now"
                  onClick={() => void open(row, true)}
                >
                  Import again
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
