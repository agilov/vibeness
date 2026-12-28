import { Badge, Button, Input, Select } from '@vibeness/ui';
import { Check, Copy, Globe, MessageSquare, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { feature, useLive, type Chat, type ChatSummary } from '@vibeness/sdk/window';
import { AboveComposer } from '@features/composer';
import { Over, Page } from '@features/desktop';
import { ChatMark } from '@features/sidebar';
import type { Access } from './types.ts';
import './websites.css';

const NONE: Access[] = [];
const PAGE = 'websites.page';
type Way = 'address' | 'link';
const WAYS: Array<[Way, string]> = [['address', 'The website shows an address'], ['link', 'The website asks for a link']];

function until(at: number): string {
  const minutes = Math.max(1, Math.round((at - Date.now()) / 60_000));
  if (minutes < 90) return `${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 36 ? `${hours} h` : `${Math.round(hours / 24)} days`;
}

export default feature((v) => {
  const all = v.live<Access[]>('all');
  const online = v.live<string[]>('online');
  const useAll = () => useLive(all) ?? NONE;
  const relay = v.kept('relay', '');

  const open = (chat: string, profile = v.app.profile.get()) => {
    if (profile !== v.app.profile.get()) v.app.profile.set(profile);
    v.app.page.set(null);
    v.app.chat.set(chat);
  };
  const useNames = () => {
    const agents = useLive(v.base.agents);
    const profiles = useLive(v.base.profiles);
    const here = useLive(v.app.profile);
    return {
      agent: (id: string) => agents.find((a) => a.id === id)?.title ?? 'an agent that is off',
      /** Only when it is another one than that of the window. */
      profile: (id: string) => (id === here ? null : (profiles.find((p) => p.id === id)?.name ?? null)),
    };
  };

  /** Allow or refuse, with the reason if it does not work any more. */
  function Decide({ access }: { access: Access }) {
    const [error, setError] = useState<string | null>(null);
    const say = (action: 'allow' | 'end') => void v.call(action, { id: access.id }).catch((e: Error) => setError(e.message));
    // The second half of a double click may hit the next one, which has moved up.
    return (
      <span className="web-decide">
        {error && <span role="alert">{error}</span>}
        <Button size="sm" variant="ghost" aria-label={`Refuse ${access.origin}`} onClick={() => say('end')}>Refuse</Button>
        <Button size="sm" variant="primary" aria-label={`Allow ${access.origin}`} onClick={(e) => e.detail < 2 && say('allow')}>Allow</Button>
      </span>
    );
  }

  /** What waits for the owner, over whatever is open. */
  function Waiting() {
    const page = useLive(v.app.page);
    // There, they are in the list.
    const asking = useAll().filter((a) => a.state === 'asks' && page !== PAGE);
    const chats = useLive(v.base.chats);
    const chat = useLive(v.app.chat);
    const names = useNames();
    const stuck = chats.filter((c) => c.from?.kind === 'guest' && c.status === 'asks' && (page !== null || c.id !== chat));
    if (asking.length + stuck.length === 0) return null;
    return (
      <div className="web-waiting" role="region" aria-label="Websites that wait for you">
        {asking.map((a) => {
          const profile = names.profile(a.profile);
          return (
            <div key={a.id} className="web-ask" role="status">
              <Globe size={14} />
              <span>
                <strong>{a.origin}</strong> wants to chat with {names.agent(a.agent)}{profile && ` in the profile ${profile}`}.
                <small>It gets one chat on your account. The agent has no files and no commands there{a.tools ? ', and uses the tools of this website without asking you' : ''}.</small>
              </span>
              <Decide access={a} />
            </div>
          );
        })}
        {stuck.map((c) => (
          <div key={c.id} className="web-ask" role="status">
            <Globe size={14} />
            <span><strong>{siteOf(c)}</strong> is waiting for your approval.</span>
            <Button size="sm" variant="ghost" onClick={() => open(c.id)}>Review</Button>
          </div>
        ))}
      </div>
    );
  }
  const siteOf = ({ from }: Pick<ChatSummary, 'from'>) => (from?.kind === 'guest' ? from.site : null);

  function Mark({ chat }: { chat: ChatSummary }) {
    const site = siteOf(chat);
    return site && <span className="web-mark" role="img" aria-label={`Chat of ${site}`} title={`Chat of ${site}`}><Globe size={12} /></span>;
  }

  function Note({ chat }: { chat: Chat | null }) {
    const known = useAll();
    const site = chat && siteOf(chat);
    if (!site) return null;
    const isOpen = known.some((a) => a.chat === chat.id && a.state === 'open');
    return (
      <div className="web-note" role="note">
        <Globe size={13} />
        <span><strong>{site}</strong> {isOpen ? 'uses this chat and sees its messages.' : 'has used this chat and does not see it any more.'}</span>
      </div>
    );
  }

  function Connect() {
    const [way, setWay] = useState<Way>('address');
    const [agents, setAgents] = useState<Array<{ id: string; title: string }> | null>(null);
    const [agent, setAgent] = useState('');
    const [address, setAddress] = useState('');
    const [origin, setOrigin] = useState('');
    const relayNow = useLive(relay);
    const there = useLive(v.base.agents);
    const connected = useLive(v.base.connected);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [made, setMade] = useState<{ id: string; origin: string; link?: string } | null>(null);
    const [copied, setCopied] = useState(false);
    const known = useAll();
    useEffect(() => {
      if (connected) void v.call<NonNullable<typeof agents>>('agents').then(setAgents, (e: Error) => setError(e.message));
    }, [connected, there]);
    const may = (agents ?? []).filter((a) => !there.find((t) => t.id === a.id)?.missing);
    const chosen = may.find((a) => a.id === agent)?.id ?? may[0]?.id;
    const isReady = !busy && chosen !== undefined && (way === 'address' ? address.trim() : origin.trim() && relayNow.trim());
    const go = async () => {
      setBusy(true);
      setError(null);
      setMade(null);
      setCopied(false);
      try {
        setMade(await v.call('address' === way ? 'connect' : 'link', way === 'address' ? { address, agent: chosen } : { origin, relay: relayNow, agent: chosen }));
        setAddress('');
        setOrigin('');
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    };
    // As long as nobody has opened it.
    const waits = made && known.some((a) => a.id === made.id && a.state === 'link');
    if (agents !== null && may.length === 0) return <p>No agent here can be kept from its own tools, so websites cannot use one. Claude Code, Codex and Antigravity can: turn one on in Features.</p>;
    return (
      <form className="web-form" aria-label="Connect a website" onSubmit={(e) => { e.preventDefault(); if (isReady) void go(); }}>
        <div className="web-ways">
          {WAYS.map(([id, name]) => <button key={id} type="button" aria-pressed={way === id} onClick={() => { setWay(id); setError(null); }}>{name}</button>)}
        </div>
        {way === 'address' ? (
          <label className="web-field">
            <span>Address</span>
            <Input value={address} placeholder="https://example.com/connect/CODE" onChange={(e) => setAddress(e.target.value)} />
            <small>The website shows it, or a command with it: npx vibeness https://… Both work here.</small>
          </label>
        ) : (
          <div className="web-row">
            <label className="web-field"><span>Website</span><Input value={origin} placeholder="https://example.com" onChange={(e) => setOrigin(e.target.value)} /></label>
            <label className="web-field"><span>Relay</span><Input value={relayNow} placeholder="wss://relay.example.com" onChange={(e) => relay.set(e.target.value)} /></label>
          </div>
        )}
        <footer>
          {may.length > 1 && <div role="group" aria-label="Agent"><Select value={chosen!} options={may.map((a) => ({ value: a.id, label: a.title }))} onValueChange={setAgent} /></div>}
          <Button type="submit" variant="primary" disabled={!isReady} loading={busy}>{way === 'address' ? 'Connect' : 'Create a link'}</Button>
        </footer>
        {error && <p role="alert">{error}</p>}
        {waits && !made.link && <p role="status">{made.origin} knows of it. As soon as it asks, you can allow it here.</p>}
        {waits && made.link && (
          <div className="web-link">
            <code data-testid="website-link">{made.link}</code>
            <Button size="sm" variant="ghost" aria-label="Copy the link" onClick={() => void navigator.clipboard.writeText(made.link!).then(() => setCopied(true), (e: Error) => setError(e.message))}>{copied ? <Check size={13} /> : <Copy size={13} />}</Button>
            <small>Paste it on {made.origin}. It works once, within an hour, and is not shown again.</small>
          </div>
        )}
      </form>
    );
  }

  function Line({ access: a }: { access: Access }) {
    const names = useNames();
    const isOnline = (useLive(online) ?? []).includes(a.id);
    const profile = names.profile(a.profile);
    const says = [names.agent(a.agent), profile, a.tools ? 'with its own tools' : 'only talks', `${a.state === 'open' ? 'access' : 'link'} ends in ${until(a.until)}`].filter(Boolean).join(' · ');
    return (
      <li aria-label={a.origin}>
        <div>
          <span className="web-origin">{a.origin}</span>
          <Badge variant={a.state === 'asks' ? 'warning' : 'outline'}>{a.state === 'open' ? 'Has access' : a.state === 'asks' ? 'Asks for access' : 'Link not used yet'}</Badge>
          {!isOnline && <Badge variant="danger">No connection to the relay</Badge>}
          <small>{says}</small>
        </div>
        {a.state === 'asks' ? <Decide access={a} /> : (
          <span className="web-decide">
            {a.chat && <Button variant="ghost" size="sm" aria-label={`Open the chat of ${a.origin}`} title="Open the chat" onClick={() => open(a.chat!, a.profile)}><MessageSquare size={13} /></Button>}
            <Button variant="ghost" size="sm" aria-label={`End the access of ${a.origin}`} title="End access" onClick={() => void v.call('end', { id: a.id })}><Trash2 size={13} /></Button>
          </span>
        )}
      </li>
    );
  }

  function View() {
    const known = useAll();
    return (
      <div className="web">
        <header>
          <h1>Websites</h1>
          <p>A website gets one chat with an agent on this computer, after you have allowed it. The agent has no files, commands or internet there, only the tools that the website brings.</p>
        </header>
        <Connect />
        {known.length > 0 && <ul aria-label="Websites with access">{known.map((a) => <Line key={a.id} access={a} />)}</ul>}
      </div>
    );
  }

  v.add(Page, { title: 'Websites', icon: Globe, render: View }, { name: 'page', order: 3 });
  v.add(Over, Waiting);
  v.add(ChatMark, Mark);
  v.add(AboveComposer, Note, { order: 5 });
});
