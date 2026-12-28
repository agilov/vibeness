import { Badge, Button, Input, Progress } from '@vibeness/ui';
import { Check, Cloud, Laptop, Pencil, Plus, RefreshCw, Server, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AgentMark, feature, hostOf, keepInView, useLive, usePopover, type Account, type Chat, type ChatSummary, type HostInfo } from '@vibeness/sdk/window';
import { AboveComposer, ComposerCommand, ComposerPlace } from '@features/composer';
import { Page } from '@features/desktop';
import { ChatMark } from '@features/sidebar';
import { Shell } from '@features/terminal';
import './hosts.css';

const PAGE = 'hosts.page';
const STATES: Record<HostInfo['state'], { name: string; variant: 'success' | 'warning' | 'danger' | 'default' }> = {
  online: { name: 'Connected', variant: 'success' },
  pairing: { name: 'To be confirmed', variant: 'warning' },
  connecting: { name: 'Connecting…', variant: 'default' },
  offline: { name: 'Not connected', variant: 'warning' },
  refused: { name: 'Refused', variant: 'danger' },
  outdated: { name: 'Other version', variant: 'warning' },
};

/** The base holds the connections. Here they are shown and changed, and everything that tells their chats from those of this computer. */
export default feature((v) => {
  const useHost = (id: string | null) => useLive(v.base.hosts).find((h) => h.id === id);
  const retry = (id: string) => void v.base.call('hosts.retry', { id });

  // ── In the sidebar and at the chat ──

  function Mark({ chat }: { chat: ChatSummary }) {
    const id = hostOf(chat.id);
    const host = useHost(id);
    if (id === null) return null;
    const name = host?.name ?? 'A remote host';
    return <span className="hosts-mark" data-away={host?.state !== 'online'} role="img" aria-label={`On ${name}`} title={host?.state === 'online' ? `On ${name}` : `On ${name}, which is not connected`}><Server size={12} /></span>;
  }

  function Place({ chat }: { chat: Chat | null }) {
    const hosts = useLive(v.base.hosts).filter((h) => !h.isNew);
    const here = useLive(v.app.here);
    const { ref, isOpen, setOpen, close } = usePopover();
    const own = hosts.find((h) => h.id === here);
    const name = here === null ? 'Local' : (own?.name ?? 'Remote host');
    const isAway = here !== null && own?.state !== 'online';
    const label = <><span className="hosts-sign" data-away={isAway}>{here === null ? <Laptop size={12} /> : <Server size={12} />}</span><span className="dt-footer-folder">{name}</span></>;
    const end = <span className="vn-env-sep" aria-hidden="true">/</span>;
    if (chat) return here === null ? null : <><span className="vn-footer-cwd" title={own?.url ?? undefined}>{label}</span>{end}</>;
    if (hosts.length === 0) return null;
    const choose = (host: string | null) => {
      close();
      v.app.host.set(host);
    };
    return (
      <>
        <div className="dt-dropdown-wrap" ref={ref}>
          <button type="button" className="dt-meta-trigger vn-env-part" data-open={isOpen} aria-expanded={isOpen} aria-label={`Computer: ${name}`} title="Where the agent works" onClick={() => setOpen(!isOpen)}>{label}</button>
          {isOpen && (
            <div ref={keepInView} className="dt-custom-popover dt-popover-left" data-dir="up" role="menu" aria-label="Computer">
              <button type="button" role="menuitemradio" aria-checked={here === null} className="dt-menu-item" onClick={() => choose(null)}><Laptop size={13} className="dt-menu-icon" /><span className="dt-menu-label">Local</span>{here === null && <Check size={13} className="dt-menu-check" />}</button>
              {hosts.map((h) => (
                <button key={h.id} type="button" role="menuitemradio" aria-checked={here === h.id} className="dt-menu-item" title={h.url ?? undefined} onClick={() => choose(h.id)}>
                  <Server size={13} className="dt-menu-icon" /><span className="dt-menu-label">{h.name}</span>
                  {h.state !== 'online' && <span className="dt-menu-hint">{STATES[h.state].name}</span>}
                  {here === h.id && <Check size={13} className="dt-menu-check" />}
                </button>
              ))}
              <button type="button" role="menuitem" className="dt-menu-item" onClick={() => { close(); v.app.page.set(PAGE); }}><Plus size={13} className="dt-menu-icon" /><span className="dt-menu-label">Add a remote host…</span></button>
            </div>
          )}
        </div>
        {end}
      </>
    );
  }

  /** Before the chat looks as if nothing had been said in it. */
  function Away() {
    const id = useLive(v.app.here);
    const host = useHost(id);
    // A change of its version takes a moment, and that is nothing to be told of.
    const [isLate, setLate] = useState(false);
    const isAway = id !== null && host !== undefined && host.state !== 'online';
    useEffect(() => {
      setLate(false);
      if (!isAway) return;
      const timer = setTimeout(() => setLate(true), 1_500);
      return () => clearTimeout(timer);
    }, [isAway, id]);
    if (!isAway || !isLate) return null;
    const isTrying = host.state === 'connecting' || host.state === 'offline';
    return (
      <div className="hosts-away" role="status">
        <Server size={14} />
        <span><b>{host.name}</b> is not connected. {host.why && `${host.why}. `}{isTrying && 'It is tried again by itself, and what was said there comes with it.'}</span>
        <Button size="sm" variant="ghost" onClick={() => retry(host.id)}>Try now</Button>
      </div>
    );
  }

  // ── The page ──

  /** Who is signed in there. It happens on that computer, in its terminal: no login goes over. */
  function Agents({ host }: { host: HostInfo }) {
    const agents = useLive(v.base.agentsAt(host.id)).filter((a) => a.signIn);
    const shell = useLive(v.read(Shell));
    const [accounts, setAccounts] = useState<Record<string, Account | null>>({});
    const ids = agents.filter((a) => !a.missing).map((a) => a.id).join();
    const isThere = host.state === 'online';
    useEffect(() => {
      let late = false;
      if (isThere)
        for (const agent of ids.split(',').filter(Boolean))
          void v.base.call<Account | null>('agents.account', { agent }, host.id).catch(() => null).then((account) => late || setAccounts((now) => ({ ...now, [agent]: account })));
      return () => void (late = true);
    }, [ids, isThere]);
    if (!isThere || agents.length === 0) return null;
    const signIn = (command: string) => {
      v.app.page.set(null);
      v.app.chat.set(null);
      v.app.host.set(host.id);
      void shell!.value.run(command);
    };
    return (
      <ul aria-label={`Agents on ${host.name}`}>
        {agents.map((a) => {
          const account = accounts[a.id];
          return (
            <li key={a.id}>
              <AgentMark agent={a} size={14} /> <span>{a.title}</span>
              <small>{a.missing ? 'Not installed there' : account === undefined ? 'Looking…' : account === null ? 'It cannot be found out whether it is signed in' : account.signedIn ? `Signed in${account.name ? ` as ${account.name}` : ''}` : 'Not signed in'}</small>
              {!a.missing && account !== undefined && !account?.signedIn && (shell ? <Button size="sm" variant="outline" onClick={() => signIn(a.signIn!)}>Sign in there</Button> : <code>{a.signIn}</code>)}
            </li>
          );
        })}
      </ul>
    );
  }

  function Version({ host: { version, newer, update } }: { host: HostInfo }) {
    if (update && 'error' in update) return <p role="alert" className="hosts-trouble">It stays at version {version}: {update.error}</p>;
    if (update) return <Progress value={update.part} label={update.part < 100 ? 'This version is on its way there' : 'It changes to this version. Its agents go on'} />;
    return newer ? <p role="status" className="hosts-trouble">It runs version {version}, which is newer than this one. Update Vibeness on this computer.</p> : null;
  }

  function Host({ host }: { host: HostInfo }) {
    const profiles = useLive(v.base.profiles);
    const profile = useLive(v.app.profile);
    const isHere = host.profiles.includes(profile);
    const [name, setName] = useState<string | null>(null);
    const [asks, setAsks] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const act = (action: string, args = {}) => void v.base.call(`hosts.${action}`, { id: host.id, ...args }).then(() => setError(null), (e: Error) => setError(e.message));
    const state = STATES[host.state];
    const assign = (id: string) => act('assign', { profiles: host.profiles.includes(id) ? host.profiles.filter((p) => p !== id) : [...host.profiles, id] });
    return (
      <li className="ds-card hosts-card" aria-label={host.name}>
        <div className="hosts-row">
          <span className="hosts-icon"><Server size={16} /></span>
          <div>
            {name === null ? <h2>{host.name} <Badge variant={state.variant}>{state.name}</Badge></h2> : (
              <form onSubmit={(e) => { e.preventDefault(); act('rename', { name }); setName(null); }}>
                <Input autoFocus aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setName(null); } }} />
                <Button type="submit" size="sm" disabled={!name.trim()}>Save</Button>
              </form>
            )}
            <p title={host.url ?? undefined}>{host.url ?? 'Through Vibeness Cloud'}{host.version && ` · ${host.version}`}{host.platform && ` · ${host.platform}`}</p>
          </div>
          {host.state !== 'online' && host.state !== 'connecting' && <Button size="icon" variant="ghost" aria-label={`Try ${host.name} again`} title="Try again" onClick={() => act('retry')}><RefreshCw size={13} /></Button>}
          <Button size="icon" variant="ghost" aria-label={`Rename ${host.name}`} title="Rename" onClick={() => setName(host.name)}><Pencil size={13} /></Button>
          <Button size="icon" variant="ghost" aria-label={`Remove ${host.name}`} title="Remove" onClick={() => setAsks(true)}><Trash2 size={13} /></Button>
        </div>
        {host.why && host.state !== 'online' && <p role="status" className="hosts-trouble">{host.why}.</p>}
        <Version host={host} />
        {host.update && 'error' in host.update && <Button size="sm" variant="outline" onClick={() => act('retry')}>Try again</Button>}
        {error && <p role="alert" className="hosts-trouble">{error}</p>}
        {isHere ? <Agents host={host} /> : <p role="status">It is not in the profile you are in, so its chats are not in this window.</p>}
        {profiles.length > 1 && (
          <div className="hosts-profiles" role="group" aria-label={`Profiles that see ${host.name}`}>
            <span>In the profiles</span>
            {profiles.map((p) => {
              const isIn = host.profiles.includes(p.id);
              return <button key={p.id} type="button" aria-pressed={isIn} disabled={isIn && host.profiles.length === 1} onClick={() => assign(p.id)}>{p.icon || <i style={{ background: p.color }} />} {p.name}</button>;
            })}
          </div>
        )}
        {asks && (
          <footer role="alertdialog" aria-label={`Remove ${host.name}`}>
            <p>Its chats go from this window and stay on the host, where agents go on. To come back, it has to be paired again.</p>
            <Button size="sm" variant="ghost" onClick={() => setAsks(false)}>Keep</Button>
            <Button size="sm" variant="destructive" onClick={() => act('remove')}>Remove</Button>
          </footer>
        )}
      </li>
    );
  }

  /** Both computers show a number. Whoever sat between them would make it another one. */
  function Pairing({ host }: { host: HostInfo }) {
    const [isSame, setSame] = useState(false);
    const act = (action: string) => void v.base.call(`hosts.${action}`, { id: host.id });
    useEffect(() => setSame(false), [host.code]);
    return (
      <li className="ds-card hosts-card" aria-label={`Pairing with ${host.name}`}>
        <h2>{host.code ? `Does ${host.name} show the same code?` : `Pairing with ${host.name}`}</h2>
        {host.code ? (
          <>
            <output className="hosts-code" aria-label="Code">{host.code.slice(0, 3)} {host.code.slice(3)}</output>
            <p>{isSame ? `Now answer in the terminal of ${host.name}, if you have not yet.` : `Look in its terminal, where vibeness-next pair or login waits. If the code is another one, cancel: somebody is between the two computers.`}</p>
          </>
        ) : host.state === 'refused' ? <p role="alert" className="hosts-trouble">{host.why}.</p> : <p role="status">{host.why ? `${host.why}.` : 'Connecting…'}</p>}
        <footer>
          <Button size="sm" variant="ghost" onClick={() => act('remove')}>Cancel</Button>
          {host.code && <Button size="sm" variant="primary" disabled={isSame} onClick={() => { setSame(true); act('trust'); }}>It is the same</Button>}
          {host.state === 'refused' && <Button size="sm" variant="primary" onClick={() => act('retry')}>Try again</Button>}
        </footer>
      </li>
    );
  }

  function CloudCard({ hosts }: { hosts: HostInfo[] }) {
    const cloud = useLive(v.base.cloud);
    const [error, setError] = useState<string | null>(null);
    const account = cloud?.account ?? null;
    const act = (action: string, args = {}) => void v.base.call(action, args).then(() => setError(null), (e: Error) => setError(e.message));
    useEffect(() => {
      if (account === null) return;
      const look = () => void (document.visibilityState === 'visible' && v.base.call('cloud.look').catch(() => {}));
      look();
      const timer = setInterval(look, 5_000);
      return () => clearInterval(timer);
    }, [account]);
    if (!cloud) return null;
    const { pending } = cloud;
    const servers = cloud.servers.filter((s) => !hosts.some((h) => h.node === s.node));
    const trouble = error ?? cloud.error;
    return (
      <section className="ds-card hosts-card" aria-label="Vibeness Cloud">
        <div className="hosts-row">
          <span className="hosts-icon"><Cloud size={16} /></span>
          <div>
            <h2>Vibeness Cloud</h2>
            <p>{account ?? 'Reaches your servers from everywhere. It cannot read what goes through it'}</p>
          </div>
          {account !== null ? <Button size="sm" variant="ghost" onClick={() => act('cloud.logout')}>Sign out</Button> : pending ? <Button size="sm" variant="ghost" onClick={() => act('cloud.cancel')}>Cancel</Button> : <Button size="sm" variant={hosts.length === 0 ? 'primary' : 'outline'} onClick={() => act('cloud.login')}>Sign in</Button>}
        </div>
        {pending && (
          <div role="status" className="hosts-confirm">
            <p>Confirm in the browser that this is your computer. The code there has to be the same:</p>
            <output className="hosts-code" aria-label="Code">{pending.code}</output>
            <a className="ds-btn ds-btn-sm ds-btn-primary" href={pending.url} target="_blank" rel="noreferrer">Open the page</a>
          </div>
        )}
        {trouble && <p role="alert" className="hosts-trouble">{trouble}.</p>}
        {account !== null && servers.length > 0 && (
          <ul aria-label="Servers of the account">
            {servers.map((s) => (
              <li key={s.node}>
                <Server size={14} /> <span>{s.name}</span>
                <small>{s.online ? s.platform : 'Not connected now'}</small>
                <Button size="sm" variant="outline" disabled={!s.online} aria-label={`Connect to ${s.name}`} onClick={() => act('hosts.pair', { node: s.node })}>Connect</Button>
              </li>
            ))}
          </ul>
        )}
        {account !== null && cloud.servers.length === 0 && !trouble && <p>No server is in this account yet. Add one above.</p>}
      </section>
    );
  }

  /** The user says where the server is, and an agent does the rest in a chat. */
  function Add({ onDone }: { onDone(): void }) {
    const cloud = useLive(v.base.cloud);
    const [byLink, setByLink] = useState(false);
    const [address, setAddress] = useState('');
    const [user, setUser] = useState('root');
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    if (byLink) return <AddByLink onDone={onDone} />;
    const isIn = cloud?.account !== null && cloud !== undefined;
    const start = async () => {
      setBusy(true);
      setError(null);
      try {
        const chat = await v.call<string>('connect', { address, user, password });
        v.app.page.set(null);
        v.app.host.set(null);
        v.app.chat.set(chat);
        onDone();
      } catch (e) {
        setError((e as Error).message);
        setBusy(false);
      }
    };
    return (
      <form className="ds-card hosts-form" aria-label="Add a server" autoComplete="off" onSubmit={(e) => { e.preventDefault(); void start(); }}>
        <div className="hosts-fields">
          <label>
            <span>Address</span>
            <Input autoFocus placeholder="203.0.113.7" spellCheck={false} autoCapitalize="off" value={address} onChange={(e) => { setAddress(e.target.value); setError(null); }} />
          </label>
          <label>
            <span>User</span>
            <Input spellCheck={false} autoCapitalize="off" value={user} onChange={(e) => { setUser(e.target.value); setError(null); }} />
          </label>
          <label>
            <span>Password (optional)</span>
            <Input type="password" autoComplete="new-password" placeholder="Not needed with an SSH key" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
        </div>
        <p>An agent signs in over SSH, puts Vibeness on the server and connects it. You see all of it in a chat. The password is not shown to the agent and not kept.</p>
        {!isIn && <p role="status" className="hosts-trouble">Sign in to Vibeness Cloud first, below: it is the way to the server afterwards.</p>}
        {error && <p role="alert" className="hosts-trouble">{error}</p>}
        <footer>
          <Button type="button" variant="ghost" onClick={() => setByLink(true)}>I have a link</Button>
          <span />
          <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!address.trim() || !(user.trim() || address.includes('@')) || !isIn || busy}>Connect</Button>
        </footer>
      </form>
    );
  }

  function AddByLink({ onDone }: { onDone(): void }) {
    const [link, setLink] = useState('');
    const [name, setName] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const add = async () => {
      setBusy(true);
      setError(null);
      try {
        await v.base.call('hosts.add', { link, name });
        onDone();
      } catch (e) {
        setError((e as Error).message);
        setBusy(false);
      }
    };
    return (
      <form className="ds-card hosts-form" aria-label="Add with a link" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <label>
          <span>Link from the server</span>
          <Input autoFocus placeholder="vb2:…" value={link} onChange={(e) => { setLink(e.target.value); setError(null); }} />
          <small>The server shows one with <code>vibeness-next pair link</code>. It works once, for ten minutes. </small>
        </label>
        <label>
          <span>Name (optional)</span>
          <Input placeholder="As it calls itself" value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        {error && <p role="alert" className="hosts-trouble">{error}</p>}
        <footer>
          <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!link.trim() || busy}>Connect</Button>
        </footer>
      </form>
    );
  }

  function View() {
    // Of every profile: here is where that is changed, and one that is taken out of this profile must not be gone.
    const hosts = useLive(v.base.allHosts);
    const servers = useLive(v.base.cloud)?.servers.length ?? 0;
    const [isAdding, setAdding] = useState(false);
    return (
      <div className="hosts">
        <header>
          <div>
            <h1>Remote hosts</h1>
            <p>Agents work on another computer, and their chats are here with the others. Agents go on there when this one sleeps.</p>
          </div>
          {!isAdding && <Button variant="primary" onClick={() => setAdding(true)}><Plus size={13} /> Add</Button>}
        </header>
        {isAdding && <Add onDone={() => setAdding(false)} />}
        {hosts.length > 0 && <ul className="hosts-list" aria-label="Remote hosts">{hosts.map((h) => (h.isNew ? <Pairing key={h.id} host={h} /> : <Host key={h.id} host={h} />))}</ul>}
        <CloudCard hosts={hosts} />
        {hosts.length === 0 && servers === 0 && !isAdding && (
          <div className="ds-card hosts-none">
            <p>There is none yet. All you need is a server with Linux that you reach over SSH. Sign in to Vibeness Cloud, then choose Add: an agent sets it up.</p>
          </div>
        )}
        <p className="hosts-note">Only add computers that are yours: whoever is let in there can run commands on it. Logins and secrets stay where they are, so agents are signed in on each host. Tasks and importing work on this computer only.</p>
      </div>
    );
  }

  v.add(ComposerCommand, { about: 'About Vibeness itself, such as connecting a server that you reach over SSH', hint: 'connect root@203.0.113.7' }, { name: 'vibe' });
  v.add(ChatMark, Mark);
  v.add(ComposerPlace, Place);
  v.add(AboveComposer, Away);
  v.add(Page, { title: 'Remote hosts', icon: Server, render: View }, { name: 'page', order: 3 });
});
