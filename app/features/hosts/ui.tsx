import { Badge, Button, Input, Progress, Select, Switch } from '@vibeness/ui';
import { Laptop, Pencil, Plus, RefreshCw, Server, Trash2, Waypoints } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { AboveComposer, AgentMark, ChatMark, ComposerCommand, ComposerPlace, feature, hostOf, Menu, Page, Shell, useLive, type Account, type AgentInfo, type Chat, type ChatSummary, type HostInfo, type LoginThere, type MenuItem, type Profile } from '@vibeness/sdk/window/internal';
import './hosts.css';

const PAGE = 'hosts.page';
/** With the two permissions that it takes: to put a Worker there, and to see which accounts there are. */
const TOKEN_PAGE = `https://dash.cloudflare.com/profile/api-tokens?${new URLSearchParams({ permissionGroupKeys: JSON.stringify([{ key: 'workers_scripts', type: 'edit' }, { key: 'account_settings', type: 'read' }]), accountId: '*', zoneId: 'all', name: 'Vibeness relay' })}`;
const STATES: Record<HostInfo['state'], { name: string; variant: 'success' | 'warning' | 'danger' | 'default' }> = {
  online: { name: 'Connected', variant: 'success' },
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
    const hosts = useLive(v.base.hosts);
    const here = useLive(v.app.here);
    const own = hosts.find((h) => h.id === here);
    const name = here === null ? 'Local' : (own?.name ?? 'Remote host');
    const isAway = here !== null && own?.state !== 'online';
    const label = <><span className="hosts-sign" data-away={isAway}>{here === null ? <Laptop size={12} /> : <Server size={12} />}</span><span className="hosts-place-name">{name}</span></>;
    const end = <span className="hosts-place-end" aria-hidden="true">/</span>;
    if (chat) return here === null ? null : <><span className="hosts-place" title={own?.url ?? undefined}>{label}</span>{end}</>;
    if (hosts.length === 0) return null;
    const items: MenuItem[] = [
      { title: 'Local', icon: Laptop, checked: here === null, run: () => v.app.host.set(null) },
      ...hosts.map((h) => ({ title: h.name, icon: Server, hint: h.state === 'online' ? undefined : STATES[h.state].name, checked: here === h.id, run: () => v.app.host.set(h.id) })),
      { title: 'Add a remote host…', icon: Plus, run: () => v.app.page.set(PAGE) },
    ];
    return <><Menu label={`Computer: ${name}`} about="Where the agent works" items={items}>{label}</Menu>{end}</>;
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

  /** What is known of the login of an agent there. `why`: which one it uses cannot be said from here, and not be changed either. */
  type Known = { login: LoginThere; isChosen?: true } | { why: string; account: Account | null } | { trouble: string };
  const whose = (account: Account | null) => (account === null ? 'The agent does not say whether somebody is signed in' : !account.signedIn ? 'Nobody is signed in' : (account.name ?? 'Signed in, and the agent does not say as whom'));

  /** One agent there, in the profile of this window. Signing in happens on that computer, in its terminal: no login goes over. */
  function AgentThere({ host, agent, profile }: { host: HostInfo; agent: AgentInfo; profile: Profile }) {
    const shell = useLive(v.read(Shell));
    const all = useLive(v.profiles);
    const [known, setKnown] = useState<Known | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const { id, title, missing } = agent;
    useEffect(() => {
      if (missing) return;
      let late = false;
      const look = async (): Promise<Known> => {
        try {
          return { login: await v.base.call<LoginThere>('agents.login', { agent: id }, host.id) };
        } catch (e) {
          const { message } = e as Error;
          const why = /There is no agents\.login/.test(message) ? `The Vibeness on this server is an older one${host.version ? ` (${host.version})` : ''}. Which login is used can be chosen here once it is updated.` : /This is no server/.test(message) ? 'Which login is used is chosen at that computer.' : null;
          if (why === null) return { trouble: message };
          return { why, account: await v.base.call<Account | null>('agents.account', { agent: id }, host.id).catch(() => null) };
        }
      };
      void look().then((found) => late || setKnown(found));
      return () => void (late = true);
    }, [id, missing, host.id, host.version]);
    const names: Record<string, string> = { computer: 'Login of the server', own: `Separate, for ${profile.name}`, folder: 'Folder chosen on the server' };
    const choose = async (login: string) => {
      if (busy || login === 'folder') return;
      setBusy(true);
      setError(null);
      try {
        setKnown({ login: await v.base.call<LoginThere>('agents.use-login', { agent: id, login }, host.id), isChosen: true });
      } catch (e) {
        setError((e as Error).message);
      }
      setBusy(false);
    };
    const signIn = () => {
      v.app.page.set(null);
      v.app.chat.set(null);
      v.app.host.set(host.id);
      void shell!.value.run(agent.signIn!);
    };
    const own = known && 'login' in known ? known.login : null;
    const account = own ? own.account : known && 'account' in known ? known.account : null;
    const others = own?.shared.map((p) => all.find((o) => o.id === p.id)?.name ?? p.name) ?? [];
    return (
      <li>
        <div className="hosts-agent">
          <AgentMark agent={agent} size={14} /> <span>{title}</span>
          {own?.login && (
            <div role="group" aria-label={`Login of ${title}`} aria-busy={busy}>
              <Select value={own.login} onValueChange={(login) => void choose(login)} options={['computer', 'own', ...(own.login === 'folder' ? ['folder'] : [])].map((value) => ({ value, label: names[value]! }))} />
            </div>
          )}
          {!missing && known && !('trouble' in known) && !account?.signedIn && (shell ? <Button size="sm" variant="outline" onClick={signIn}>Sign in there</Button> : <code>{agent.signIn}</code>)}
        </div>
        <small>
          {missing ? 'Not installed there' : !known ? 'Looking…' : 'trouble' in known ? `It cannot be found out: ${known.trouble}` : `${own ? `${own.login ? names[own.login] : 'One login for the whole server'} · ` : ''}${whose(account)}`}
        </small>
        {own?.other && own.login && (
          <p className="hosts-hint"><span>{names[own.login === 'own' ? 'computer' : 'own']}: {whose(own.other)}.</span> <Button size="sm" variant="ghost" onClick={() => void choose(own.login === 'own' ? 'computer' : 'own')}>Use that one</Button></p>
        )}
        {others.length > 0 && (
          <p className="hosts-hint" role="note"><span>{others.join(', ')} {others.length === 1 ? 'has' : 'have'} the same login there, so its settings and history are shared, too.</span> {own!.login && <Button size="sm" variant="ghost" onClick={() => void choose('own')}>Make it separate</Button>}</p>
        )}
        {known && 'isChosen' in known && <p className="hosts-hint" role="status"><span>It holds for new chats. Those that have begun keep the login they were begun with.</span></p>}
        {error && <p role="alert" className="hosts-trouble">{error}</p>}
        {known && 'why' in known && <p className="hosts-hint"><span>{known.why}</span></p>}
      </li>
    );
  }

  function Agents({ host }: { host: HostInfo }) {
    const agents = useLive(v.base.agentsAt(host.id)).filter((a) => a.signIn);
    const at = useLive(v.app.profile);
    const all = useLive(v.profiles);
    const profile = all.find((p) => p.id === at);
    if (host.state !== 'online' || agents.length === 0 || !profile) return null;
    return (
      <div className="hosts-agents">
        <p>Agents{all.length > 1 && <> in the profile <b>{profile.name}</b></>}. With the login of the server, chats get its MCP servers, skills and permissions.</p>
        <ul aria-label={`Agents on ${host.name}`}>{agents.map((a) => <AgentThere key={`${at} ${a.id}`} host={host} agent={a} profile={profile} />)}</ul>
      </div>
    );
  }

  function Version({ host: { version, newer, update } }: { host: HostInfo }) {
    if (update && 'error' in update) return <p role="alert" className="hosts-trouble">It stays at version {version}: {update.error}</p>;
    if (update) return <Progress value={update.part} label={update.part < 100 ? 'This version is on its way there' : 'It changes to this version. Its agents go on'} />;
    return newer ? <p role="status" className="hosts-trouble">It runs version {version}, which is newer than this one. Update Vibeness on this computer.</p> : null;
  }

  function Host({ host }: { host: HostInfo }) {
    const profiles = useLive(v.profiles);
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
            <p title={host.url}>{host.way === 'relay' ? `Through ${host.url}` : host.url}{host.version && ` · ${host.version}`}{host.platform && ` · ${host.platform}`}</p>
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
            <p>Its chats go from this window and stay on the host, where agents go on. To come back, it needs a new link.</p>
            <Button size="sm" variant="ghost" onClick={() => setAsks(false)}>Keep</Button>
            <Button size="sm" variant="destructive" onClick={() => act('remove')}>Remove</Button>
          </footer>
        )}
      </li>
    );
  }

  /** A text to be taken to another computer. */
  function Taken({ label, text, children }: { label: string; text: string; children: ReactNode }) {
    const [copied, setCopied] = useState(false);
    useEffect(() => setCopied(false), [text]);
    return (
      <div className="hosts-taken">
        <div>
          <Input readOnly aria-label={label} value={text} onFocus={(e) => e.target.select()} />
          <Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy'}</Button>
        </div>
        <p>{children}</p>
      </div>
    );
  }

  /** One relay more would be one more thing to explain, so there is one way to each of these. */
  function NoRelay({ addServer }: { addServer: (() => void) | null }) {
    const [way, setWay] = useState<'cloudflare' | 'link' | null>(null);
    if (way === 'cloudflare') return <OnCloudflare onDone={() => setWay(null)} />;
    if (way === 'link') return <RelayLink onDone={() => setWay(null)} />;
    return (
      <ul className="hosts-ways" aria-label="Ways to a relay">
        {addServer && (
          <li>
            <div><b>On a server of yours</b><small>One with Linux that is reached from the internet. An agent sets it up, and it is a remote host, too</small></div>
            <Button size="sm" variant="primary" onClick={addServer}>Add a server</Button>
          </li>
        )}
        <li>
          <div><b>At Cloudflare</b><small>Without a server. The free plan is enough, and there is nothing to look after</small></div>
          <Button size="sm" variant="outline" onClick={() => setWay('cloudflare')}>Set up</Button>
        </li>
        <li>
          <div><b>There is one already</b><small>Another computer of yours shows its link here, too</small></div>
          <Button size="sm" variant="outline" onClick={() => setWay('link')}>Enter its link</Button>
        </li>
      </ul>
    );
  }

  function RelayLink({ onDone }: { onDone(): void }) {
    const [link, setLink] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const add = () => {
      setBusy(true);
      setError(null);
      void v.base.call('relay.set', { link }).then(onDone, (e: Error) => { setError(e.message); setBusy(false); });
    };
    return (
      <form className="hosts-form" aria-label="Add a relay" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <label>
          <span>Link of the relay</span>
          <Input autoFocus placeholder="vbr1:…" spellCheck={false} autoComplete="off" value={link} onChange={(e) => { setLink(e.target.value); setError(null); }} />
          <small>On a computer that has it: Settings → Remote hosts → Relay → Show link.</small>
        </label>
        {error && <p role="alert" className="hosts-trouble">{error}.</p>}
        <footer>
          <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!link.trim() || busy}>Add</Button>
        </footer>
      </form>
    );
  }

  type Asked = { accounts: Array<{ id: string; name: string }> } | { exists: true } | null;
  function OnCloudflare({ onDone }: { onDone(): void }) {
    const [token, setToken] = useState('');
    const [account, setAccount] = useState<string | undefined>();
    const [asked, setAsked] = useState<Asked>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const put = (more: { account?: string; replace?: boolean } = {}) => {
      setBusy(true);
      setError(null);
      setAsked(null);
      const of = more.account ?? account;
      setAccount(of);
      void v.base.call<Asked>('relay.cloudflare', { token, account: of, replace: more.replace }).then(
        (said) => { if (said === null) return onDone(); setAsked(said); setBusy(false); },
        (e: Error) => { setError(e.message); setBusy(false); },
      );
    };
    return (
      <form className="hosts-form" aria-label="Set up a relay at Cloudflare" autoComplete="off" onSubmit={(e) => { e.preventDefault(); put(); }}>
        <ol className="hosts-steps">
          <li>Open <a href="https://dash.cloudflare.com/sign-up" target="_blank" rel="noreferrer">Cloudflare</a> and sign in, or sign up for free. No domain and no card are needed.</li>
          <li><a href={TOKEN_PAGE} target="_blank" rel="noreferrer">Create a token</a>. That page is filled in already: choose “Continue to summary”, then “Create Token”, and copy what it shows.</li>
          <li>Enter it here. It is used once and not kept.</li>
        </ol>
        <label>
          <span>Token</span>
          <Input autoFocus type="password" autoComplete="new-password" value={token} disabled={busy} onChange={(e) => { setToken(e.target.value); setError(null); setAsked(null); setAccount(undefined); }} />
        </label>
        {busy && <p role="status">The relay is being set up. A new address may take some minutes until it is known everywhere.</p>}
        {error && <p role="alert" className="hosts-trouble">{error}.</p>}
        {asked && 'accounts' in asked && (
          <div role="group" aria-label="Accounts" className="hosts-choice">
            <p>The token is for several accounts. In which one?</p>
            {asked.accounts.map((one) => <Button key={one.id} type="button" size="sm" variant="outline" onClick={() => put({ account: one.id })}>{one.name}</Button>)}
          </div>
        )}
        {asked && 'exists' in asked && (
          <div role="alertdialog" aria-label="There is a relay already" className="hosts-choice">
            <p>There is a relay of Vibeness in this account already. If one of your computers has its link, enter that one instead. A new one takes its place, and computers that use the old one have to be added again.</p>
            <Button type="button" size="sm" variant="destructive" onClick={() => put({ replace: true })}>Replace it</Button>
          </div>
        )}
        <footer>
          <Button type="button" variant="ghost" onClick={onDone}>{busy ? 'Close' : 'Cancel'}</Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!token.trim() || busy || asked !== null}>Set up</Button>
        </footer>
      </form>
    );
  }

  function Relay({ addServer }: { addServer: (() => void) | null }) {
    const relay = useLive(v.base.relay);
    const [asks, setAsks] = useState(false);
    const [link, setLink] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    if (!relay) return null;
    const act = (action: string) => void v.base.call<string>(action).then((said) => { setError(null); setAsks(false); setLink(action === 'relay.link' ? said : null); }, (e: Error) => setError(e.message));
    return (
      <section className="ds-card hosts-card" aria-label="Relay">
        <div className="hosts-row">
          <span className="hosts-icon"><Waypoints size={16} /></span>
          <div>
            <h2>Relay</h2>
            <p>{relay.url ?? 'Your computers find each other through it from everywhere. It is yours, and cannot read what goes through it'}</p>
          </div>
          {relay.url !== null && (
            <>
              <Button size="sm" variant="ghost" onClick={() => (link === null ? act('relay.link') : setLink(null))}>{link === null ? 'Show link' : 'Hide link'}</Button>
              <Button size="icon" variant="ghost" aria-label="Remove the relay" title="Remove" onClick={() => setAsks(true)}><Trash2 size={13} /></Button>
            </>
          )}
        </div>
        {relay.url === null && <NoRelay addServer={addServer} />}
        {link !== null && relay.url !== null && <Taken label="Link of the relay" text={link}>For another server or computer of yours that is to use this relay. The link opens none of your computers.</Taken>}
        {error && <p role="alert" className="hosts-trouble">{error}.</p>}
        {asks && relay.url !== null && (
          <footer role="alertdialog" aria-label="Remove the relay">
            <p>This computer is not reached through it any more. The relay itself goes on, and hosts that you have added stay connected.</p>
            <Button size="sm" variant="ghost" onClick={() => setAsks(false)}>Keep</Button>
            <Button size="sm" variant="destructive" onClick={() => act('relay.remove')}>Remove</Button>
          </footer>
        )}
      </section>
    );
  }

  /** The other way round: this computer is a host for others of the user. */
  function ThisComputer() {
    const relay = useLive(v.base.relay);
    const devices = useLive(v.base.devices) ?? [];
    const [link, setLink] = useState<string | null>(null);
    const [leaving, setLeaving] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const count = devices.length;
    // The link works once: whoever has come has used it.
    useEffect(() => setLink(null), [count, relay?.isHost]);
    if (!relay || relay.url === null) return null;
    const act = (action: string, args = {}) => v.base.call<any>(action, args).then((said) => (setError(null), said), (e: Error) => setError(e.message));
    const gone = devices.find((d) => d.id === leaving);
    return (
      <section className="ds-card hosts-card" aria-label="This computer">
        <div className="hosts-row">
          <span className="hosts-icon"><Laptop size={16} /></span>
          <div>
            <h2>This computer {relay.isHost && (relay.isReached ? <Badge variant="success">Reachable</Badge> : <Badge variant={relay.trouble ? 'warning' : 'default'}>{relay.trouble ? 'Not reachable' : 'Connecting…'}</Badge>)}</h2>
            <p>{relay.isHost ? 'Devices that you let in work here as you do, as long as this computer is awake' : 'Work here from another computer of yours'}</p>
          </div>
          <Switch aria-label="Reach this computer from elsewhere" checked={relay.isHost} onCheckedChange={(on) => void act('relay.serve', { on })} />
        </div>
        {relay.isHost && relay.trouble && <p role="status" className="hosts-trouble">{relay.trouble}. It is tried again by itself.</p>}
        {relay.isHost && count > 0 && (
          <ul aria-label="Devices that may connect">
            {devices.map((d) => (
              <li key={d.id}>
                <span>{d.name}</span>
                <small>{d.online ? 'Connected' : `Last here ${new Date(d.seenAt).toLocaleString()}`}</small>
                <Button size="sm" variant="ghost" aria-label={`Remove ${d.name}`} onClick={() => setLeaving(d.id)}>Remove</Button>
              </li>
            ))}
          </ul>
        )}
        {relay.isHost && link === null && !gone && <Button size="sm" variant="outline" disabled={!relay.isReached} onClick={() => void act('devices.link').then((said) => said && setLink(said.link))}><Plus size={13} /> Let a device in</Button>}
        {relay.isHost && link !== null && <Taken label="Link for a device" text={link}>Enter it on the other computer under Settings → Remote hosts → Add → I have a link. It works once, for ten minutes. Whoever has it can run commands on this computer.</Taken>}
        {error && <p role="alert" className="hosts-trouble">{error}.</p>}
        {gone && (
          <footer role="alertdialog" aria-label={`Remove ${gone.name}`}>
            <p>{gone.name} is out at once, and needs a new link to come back.</p>
            <Button size="sm" variant="ghost" onClick={() => setLeaving(null)}>Keep</Button>
            <Button size="sm" variant="destructive" onClick={() => { setLeaving(null); void act('devices.revoke', { id: gone.id }); }}>Remove</Button>
          </footer>
        )}
      </section>
    );
  }

  /** The user says where the server is, and an agent does the rest in a chat. */
  function Add({ onDone }: { onDone(): void }) {
    const relay = useLive(v.base.relay);
    const [byLink, setByLink] = useState(false);
    const [address, setAddress] = useState('');
    const [user, setUser] = useState('root');
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    if (byLink) return <AddByLink onDone={onDone} />;
    const hasRelay = !!relay?.url;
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
        {!hasRelay && <p role="status">You have no relay yet, so this server becomes it, too. It has to be reached from the internet. If it is not, set one up at Cloudflare first, below.</p>}
        {error && <p role="alert" className="hosts-trouble">{error}</p>}
        <footer>
          <Button type="button" variant="ghost" onClick={() => setByLink(true)}>I have a link</Button>
          <span />
          <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!address.trim() || !(user.trim() || address.includes('@')) || busy}>Connect</Button>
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
          <span>Link of the host</span>
          <Input autoFocus placeholder="vb2:…" value={link} onChange={(e) => { setLink(e.target.value); setError(null); }} />
          <small>A server shows one with <code>vibeness pair</code>, a computer on this page under This computer. It works once, for ten minutes.</small>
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
    const hasRelay = !!useLive(v.base.relay)?.url;
    const [isAdding, setAdding] = useState(false);
    return (
      <div className="hosts">
        <header>
          <div>
            <h1>Remote hosts</h1>
            <p>Agents work on another computer, and their chats are here with the others. Agents go on there when this one sleeps.</p>
          </div>
          {!isAdding && <Button variant={hasRelay || hosts.length > 0 ? 'primary' : 'outline'} onClick={() => setAdding(true)}><Plus size={13} /> Add</Button>}
        </header>
        {isAdding && <Add onDone={() => setAdding(false)} />}
        {hosts.length > 0 && <ul className="hosts-list" aria-label="Remote hosts">{hosts.map((h) => <Host key={h.id} host={h} />)}</ul>}
        {hosts.length === 0 && hasRelay && !isAdding && (
          <div className="ds-card hosts-none">
            <p>There is none yet. All you need is a server with Linux that you reach over SSH. Choose Add: an agent sets it up.</p>
          </div>
        )}
        <Relay addServer={isAdding ? null : () => setAdding(true)} />
        <ThisComputer />
        <p className="hosts-note">Only add computers that are yours: whoever is let in there can run commands on it. Logins and secrets stay where they are, so agents are signed in on each host, and use the login that is there. Tasks and importing work on this computer only.</p>
      </div>
    );
  }

  v.add(ComposerCommand, { about: 'About Vibeness itself: make a tool for it, or connect a server that you reach over SSH', hint: 'make a tool, or connect root@203.0.113.7' }, { name: 'vibe' });
  v.add(ChatMark, Mark);
  v.add(ComposerPlace, Place);
  v.add(AboveComposer, Away);
  v.add(Page, { title: 'Remote hosts', icon: Server, render: View }, { name: 'page', order: 3 });
});
