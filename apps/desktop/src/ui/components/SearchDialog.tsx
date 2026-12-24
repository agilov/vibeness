import { Search, Settings } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { FoundChat } from '../../server/types';
import { hostApiFetch } from '../api';
import { findSettings, type SettingEntry } from '../settings-index';
import { HarnessTileGlyph } from './HarnessesPage';
import type { MultiHostThreadSummary } from './SidebarThreads';

interface SearchDialogProps {
  hosts: Array<{ id: string; name: string }>;
  threads: MultiHostThreadSummary[];
  onClose: () => void;
  /** `at`: a place in the chat that was found. */
  onOpenChat: (thread: { id: string; hostId: string }, at?: { chat: string; message: number; text: string }) => void;
  onImport: (hostId: string, chat: FoundChat) => void;
  onOpenSetting: (setting: SettingEntry) => void;
}

type HostChat = FoundChat & { hostId: string; hostName: string };
interface Item {
  id: string;
  run: (() => void) | null;
  content: ReactNode;
}

const RECENT = 8;
const clean = (text: string) => text.toLowerCase().replaceAll('ё', 'е');

/** Marks the words of the query, in any form: the end of a longer word may differ. */
function Marked({ text, query }: { text: string; query: string }) {
  const words = (query.match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 1);
  if (words.length === 0) return text;
  const stems = words.map((w) => (w.length > 5 ? w.slice(0, -2) : w).replace(/[её]/gi, '[её]'));
  const pattern = new RegExp(`((?<![\\p{L}\\p{N}])(?:${stems.join('|')})[\\p{L}\\p{N}]*)`, 'giu');
  return text.split(pattern).map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part));
}

function ago(at: number): string {
  const days = Math.floor((Date.now() - at) / 86_400_000);
  if (days === 0) return new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

const folderOf = (cwd: string) => cwd.split('/').filter(Boolean).pop() ?? cwd;

/** One field for everything in the profile: what was said in the chats, and the settings. */
export function SearchDialog({ hosts, threads, onClose, onOpenChat, onImport, onOpenSetting }: SearchDialogProps) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<{ query: string; chats: HostChat[]; failed: string[] }>({ query: '', chats: [], failed: [] });
  const [selected, setSelected] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const hostsKey = JSON.stringify(hosts);
  const wanted = query.trim();

  // Taken while rendering: afterwards the field has the focus already.
  const [before] = useState(() => document.activeElement);
  useEffect(
    () => () => {
      // Unless something else has taken the focus by now.
      if (before instanceof HTMLElement && (!document.activeElement || document.activeElement === document.body)) before.focus();
    },
    [before],
  );

  useEffect(() => {
    if (!wanted) return;
    let stale = false;
    const timer = setTimeout(() => {
      const all = JSON.parse(hostsKey) as SearchDialogProps['hosts'];
      const lists: HostChat[][] = all.map(() => []);
      const failed: string[] = [];
      let waiting = all.length;
      all.forEach(async (host, i) => {
        try {
          const res = await hostApiFetch(host.id, `/search?q=${encodeURIComponent(wanted)}`);
          if (!res.ok) throw new Error();
          const { chats } = (await res.json()) as { chats: FoundChat[] };
          lists[i] = chats.map((chat) => ({ ...chat, hostId: host.id, hostName: host.name }));
        } catch {
          failed.push(host.name);
        }
        waiting--;
        // A slow machine does not hold up the others.
        if (!stale && (waiting === 0 || lists.flat().length > 0)) setFound({ query: wanted, chats: lists.flat(), failed: [...failed] });
      });
    }, 120);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [wanted, hostsKey]);

  const sections = useMemo(() => {
    const chatRow = (o: {
      harness: string; title: string; cwd: string; at: number; host?: string; note?: string; excerpt?: string;
    }) => (
      <>
        <HarnessTileGlyph id={o.harness} size={14} />
        <span className="vn-search-text">
          <span className="vn-search-title"><Marked text={o.title} query={wanted} /></span>
          {o.excerpt && <span className="vn-search-excerpt"><Marked text={o.excerpt} query={wanted} /></span>}
        </span>
        <span className="vn-search-meta">{[o.note, o.host, folderOf(o.cwd), ago(o.at)].filter(Boolean).join(' · ')}</span>
      </>
    );
    const fromList = (t: MultiHostThreadSummary): Item => ({
      id: `${t.hostId ?? 'local'}:${t.id}`,
      run: () => onOpenChat({ id: t.id, hostId: t.hostId ?? 'local' }),
      content: chatRow({ harness: t.providerId, title: t.title, cwd: t.cwd, at: t.updatedAt, host: t.hostName }),
    });
    const own = threads.filter((t) => t.messageCount > 0 && !t.guestOrigin);
    if (!wanted) {
      const recent = [...own].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, RECENT);
      return [{ title: 'Recent chats', items: recent.map(fromList) }];
    }

    const several = hosts.length > 1;
    const here: Item[] = [];
    const elsewhere: Item[] = [];
    for (const chat of found.chats) {
      const { threadId, hostId } = chat;
      const info = { harness: chat.harness, title: chat.title, cwd: chat.cwd, at: chat.updatedAt, host: several ? chat.hostName : undefined };
      if (!threadId) {
        elsewhere.push({
          id: `${hostId}:${chat.key}`,
          run: chat.inDevtools ? null : () => onImport(hostId, chat),
          content: chatRow({ ...info, note: chat.inDevtools ? 'In Web DevTools' : 'Import', excerpt: chat.excerpts[0]?.text }),
        });
        continue;
      }
      const [first, second] = chat.excerpts;
      const open = (hit?: FoundChat['excerpts'][number]) => () =>
        onOpenChat({ id: threadId, hostId }, hit && { chat: chat.id, message: hit.message, text: hit.text });
      here.push({ id: `${hostId}:${threadId}`, run: open(first), content: chatRow({ ...info, excerpt: first?.text }) });
      if (second) {
        here.push({
          id: `${hostId}:${threadId}:2`,
          run: open(second),
          content: <span className="vn-search-excerpt vn-search-more"><Marked text={second.text} query={wanted} /></span>,
        });
      }
    }
    // The index knows whole words. Titles are also found while a word is being typed.
    const known = new Set(here.map((item) => item.id));
    const words = clean(wanted).split(/\s+/);
    const byTitle = own.filter((t) => words.every((w) => clean(t.title).includes(w)) && !known.has(`${t.hostId ?? 'local'}:${t.id}`));
    const settings = findSettings(wanted).map((s): Item => ({
      id: `setting:${s.title}`,
      run: () => onOpenSetting(s),
      content: (
        <>
          <Settings size={14} />
          <span className="vn-search-text"><span className="vn-search-title">{s.title}</span></span>
          <span className="vn-search-meta">{s.where}</span>
        </>
      ),
    }));
    return [
      { title: 'Settings', items: settings },
      { title: 'Chats', items: [...byTitle.slice(0, 5).map(fromList), ...here] },
      { title: 'Not in Vibeness', items: elsewhere },
    ].filter((s) => s.items.length > 0);
  }, [wanted, found, threads, hosts.length, onOpenChat, onImport, onOpenSetting]);

  const items = sections.flatMap((s) => s.items).filter((item) => item.run);
  const current = items[Math.min(selected, items.length - 1)];

  useEffect(() => setSelected(0), [wanted]);
  useEffect(() => {
    list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [current?.id]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && items.length > 0) setSelected((Math.min(selected, items.length - 1) + step + items.length) % items.length);
    else if (e.key === 'Enter') current?.run?.();
    else if (e.key === 'Escape') onClose();
    else return;
    e.preventDefault();
  };

  const searching = wanted !== '' && found.query !== wanted;
  const shorter = wanted.split(/\s+/).slice(0, -1).join(' ');

  return createPortal(
    <div className="vn-modal-backdrop vn-search-backdrop" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="vn-search" role="dialog" aria-modal="true" aria-label="Search" onKeyDown={onKeyDown}>
        <div className="vn-search-field">
          <Search size={16} />
          <input
            autoFocus
            type="text"
            role="combobox"
            aria-expanded
            aria-controls="vn-search-results"
            aria-activedescendant={current ? `vn-search-${current.id}` : undefined}
            aria-label="Search chats and settings"
            placeholder="Search chats and settings"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
        <div className="vn-search-results" id="vn-search-results" role="listbox" aria-label="Results" ref={list}>
          {sections.map((section) => (
            <div key={section.title} role="group" aria-label={section.title}>
              <h3>{section.title}</h3>
              {section.items.map((item) => (
                <div
                  key={item.id}
                  id={`vn-search-${item.id}`}
                  className="vn-search-item"
                  role="option"
                  aria-selected={item === current}
                  aria-disabled={!item.run}
                  title={item.run ? undefined : 'Choose + → Move to Vibeness in Web DevTools to continue it here'}
                  onMouseMove={() => {
                    const at = items.indexOf(item);
                    if (at !== -1 && item !== current) setSelected(at);
                  }}
                  onClick={() => item.run?.()}
                >
                  {item.content}
                </div>
              ))}
            </div>
          ))}
          {sections.length === 0 && !searching && (
            <p className="vn-search-none">
              {wanted ? `Nothing found for “${wanted}”.` : 'No chats yet.'}{' '}
              {shorter && (
                <button type="button" onClick={() => setQuery(shorter)}>
                  Search for “{shorter}”
                </button>
              )}
            </p>
          )}
          {!searching && wanted && found.failed.length > 0 && (
            <p className="vn-search-none">Could not search on {found.failed.join(', ')}: no connection, or an older version of Vibeness.</p>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
