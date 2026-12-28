import { Button, Checkbox, Input, Progress } from '@vibeness/ui';
import { Download, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AgentMark, derived, feature, useLive } from '@vibeness/sdk/window';
import { First, Page } from '@features/desktop';
import type { FoundProfile, FoundSession, Job } from './types.ts';
import './import.css';

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
const NAMED = 3;
const some = (titles: string[]) => titles.slice(0, NAMED).map((t) => `“${t}”`).join(', ') + (titles.length > NAMED ? ` and ${titles.length - NAMED} more` : '');

function when(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 60 * 24) return `${Math.floor(minutes / 60)} h ago`;
  const day = new Date(at);
  return day.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(day.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}

/** What a line says about a profile, besides its name. */
function countOf({ chats, fresh, here }: FoundProfile): string {
  if (chats === 0) return 'No chats';
  if (here !== true) return count(chats, 'chat');
  return fresh === 0 ? `${count(chats, 'chat')}, all here` : `${count(chats, 'chat')}, ${fresh} new`;
}

export default feature((v) => {
  const job = v.live<Job>('job');

  function OlderVibeness() {
    const now = useLive(job);
    const connected = useLive(v.base.connected);
    const [found, setFound] = useState<FoundProfile[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    /** Where the user has decided otherwise. */
    const [chosen, setChosen] = useState<Record<string, boolean>>({});
    const isRunning = now?.status === 'running';
    useEffect(() => {
      if (!connected || isRunning) return;
      let late = false;
      v.call<FoundProfile[]>('look').then((all) => late || (setFound(all), setError(null)), (e: Error) => late || setError(e.message));
      return () => void (late = true);
    }, [connected, isRunning]);
    if (error) return <p role="alert">{error}</p>;
    if (!now || !found) return <p role="status">Looking for the older Vibeness…</p>;
    if (found.length === 0) return <p>There is no older Vibeness on this computer.</p>;
    // What the user has removed here comes back only if they say so.
    const isWanted = (p: FoundProfile) => chosen[p.id] ?? p.here !== 'removed';
    const wanted = found.filter(isWanted);
    const news = wanted.reduce((sum, p) => sum + p.fresh, 0);
    const isAll = wanted.length === found.length && found.every((p) => !p.here);
    const isNothing = news === 0 && wanted.every((p) => p.here === true);
    const { result, done, all } = now;
    return (
      <>
        <ul className="imp-profiles" aria-label="Profiles">
          {found.map((p) => (
            <li key={p.id}>
              <Checkbox checked={isWanted(p)} disabled={isRunning} onCheckedChange={(on) => setChosen({ ...chosen, [p.id]: on })} label={<>{p.icon ? <span className="imp-emoji" aria-hidden="true">{p.icon}</span> : <i style={{ background: p.color }} />}{p.name}</>} />
              <span className="imp-count">{countOf(p)}</span>
              {p.here === 'removed' && <small>This profile was removed here. With a tick, it comes again.</small>}
              {p.changed.length > 0 && <small>{p.changed.length === 1 ? 'One has' : `${p.changed.length} have`} gone on there since, and stay{p.changed.length === 1 ? 's' : ''} here as {p.changed.length === 1 ? 'it was' : 'they were'}: {some(p.changed)}.</small>}
              {p.removed > 0 && <small>{count(p.removed, 'chat')} that you have removed here {p.removed === 1 ? 'does' : 'do'} not come again.</small>}
              {p.damaged > 0 && <small>{count(p.damaged, 'entry').replace('entrys', 'entries')} cannot be read and {p.damaged === 1 ? 'is' : 'are'} left out.</small>}
              {p.notes.map((note) => <small key={note}>{note}</small>)}
            </li>
          ))}
        </ul>
        {isRunning ? (
          <div className="imp-progress" role="status">
            <Progress value={all === 0 ? 0 : Math.min(100, Math.round((done / all) * 100))} />
            <span>{all === 0 ? 'Looking what there is…' : `${done} of ${count(all, 'chat')}`}</span>
          </div>
        ) : (
          <div className="imp-go">
            <Button variant="primary" disabled={isNothing || wanted.length === 0} onClick={() => void v.call('bring', { profiles: wanted.map((p) => p.id) }).catch((e: Error) => setError(e.message))}>
              {isAll ? 'Bring everything' : isNothing && wanted.length > 0 ? 'Everything is here' : news > 0 ? `Bring ${count(news, 'chat')}` : 'Bring the profiles'}
            </Button>
            {now.status === 'stopped' && <p role="status">It was interrupted. What is here is whole; the rest can follow.</p>}
            {now.status === 'done' && result && (
              <div role="status">
                <p>{result.brought === 0 ? 'No new chats.' : `${count(result.brought, 'chat')} brought.`}</p>
                {result.failed > 0 && <p>{count(result.failed, 'chat')} could not be brought.</p>}
                {result.unsent > 0 && <p>{count(result.unsent, 'message')} waiting there {result.unsent === 1 ? 'was' : 'were'} never sent, and {result.unsent === 1 ? 'is' : 'are'} not here.</p>}
                {result.notes.map((note) => <p key={note}>{note}</p>)}
              </div>
            )}
          </div>
        )}
        <p className="imp-hint">Nothing is changed there. A chat goes on in the same session, so write in it here or there, and not in both. Logins stay in the folder of the older Vibeness and are only named here: keep it.</p>
      </>
    );
  }

  function Programs() {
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
      <>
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
      </>
    );
  }

  const View = () => (
    <div className="imp">
      <h1>Import chats</h1>
      <section aria-label="From the older Vibeness">
        <h2>From the older Vibeness</h2>
        <OlderVibeness />
      </section>
      <section aria-label="From Claude Code and other agents">
        <h2>From Claude Code and other agents</h2>
        <Programs />
      </section>
    </div>
  );
  v.add(Page, { title: 'Import chats', icon: Download, render: View }, { name: 'page', order: 3 });

  function Welcome() {
    const now = useLive(job);
    const isDone = now?.status === 'done';
    return (
      <div className="imp-first">
        <section aria-label="Import">
          <h1>{isDone ? 'Your chats are here' : 'Take your chats with you'}</h1>
          <p>{isDone ? 'They go on where they were. What you still do in the older Vibeness can follow later, in Settings.' : 'There is an older Vibeness on this computer. Its profiles, chats and groups can come here and go on where they were.'}</p>
          <OlderVibeness />
        </section>
        <Button variant={isDone ? 'primary' : 'ghost'} disabled={now?.status === 'running'} onClick={() => void v.call('go-on')}>{isDone ? 'Go on' : 'Begin without them'}</Button>
      </div>
    );
  }
  v.add(First, { isNeeded: derived(() => { const now = job.get(); return now !== undefined && now.there && now.offer; }), render: Welcome }, { order: -10 });
});
