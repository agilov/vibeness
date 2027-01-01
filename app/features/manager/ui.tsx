import { Badge, Button, Input, Select, Switch } from '@vibeness/ui';
import { Blocks, ChevronRight } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { AgentMark, feature, FolderField, MessageFooter, Page, Shell, useLive, type Account, type AgentInfo, type FeatureInfo, type Setting, type Value } from '@vibeness/sdk/window/internal';
import { madeCards } from './made.tsx';
import './manager.css';

type Filter = 'all' | 'mine' | 'attention';
const FILTERS: Array<[Filter, string]> = [['all', 'All'], ['mine', 'Mine'], ['attention', 'Needs attention']];
const NEEDS = { new: 'New, waits for you to look at it', changed: 'The files have changed; the approved version runs', broken: 'Does not build' };

/** Places with room for one, as the user would call them. */
const ROOMS: Record<string, string> = { 'window.root': 'the whole window', 'window.feed': 'the messages', 'window.composer': 'the message field', 'desktop.sidebar': 'the sidebar', 'terminal.shell': 'running commands', 'panel.log': 'the account of what tools do' };

/** What it says about itself. Nobody has checked that. */
function About({ f: { about: { version, author, license, repository, uses } } }: { f: FeatureInfo }) {
  const said = [version && `Version ${version}`, author && `by ${author}`, license].filter(Boolean).join(' · ');
  const reaches = [uses?.network?.length && `the internet (${uses.network.join(', ')})`, uses?.programs?.length && `programs (${uses.programs.join(', ')})`, uses?.files && `files (${uses.files})`].filter(Boolean).join(', ');
  return (
    <>
      {(said || repository) && <p className="mgr-said">{said}{repository && <>{said && ' · '}<a href={repository} target="_blank" rel="noreferrer">Source</a></>}</p>}
      {uses && <p className="mgr-said">{reaches ? `It says that it reaches ${reaches}.` : 'It says that it reaches nothing outside of Vibeness.'}</p>}
    </>
  );
}

export default feature((v) => {
  const troubles = (f: FeatureInfo, failed: Record<string, string>) => f.error ?? failed[f.id] ?? null;

  /** Drawn for every feature in the same way: a feature only declares what can be set. */
  function Field({ feature: id, setting: s, value }: { feature: string; setting: Setting; value: Value }) {
    const [error, setError] = useState<string | null>(null);
    const [text, setText] = useState(s.type === 'secret' ? '' : String(value));
    const set = (next: Value | null) => void v.base.call('settings.set', { feature: id, name: s.id, value: next }).then(() => setError(null), (e: Error) => setError(e.message));
    return (
      <div className="mgr-field">
        <span className="mgr-name">{s.name}</span>
        {s.type === 'switch' ? (
          <Switch aria-label={s.name} checked={value === true} onCheckedChange={set} />
        ) : s.type === 'choice' ? (
          <div role="group" aria-label={s.name}>
            <Select value={String(value)} options={s.choices!.map((c) => ({ value: c.id, label: c.name }))} onValueChange={set} />
          </div>
        ) : s.type === 'folder' ? (
          <div className="mgr-folder"><FolderField label={s.name} value={text} call={v.base.call} onChange={(folder) => { setText(folder); set(folder); }} /></div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); if (s.type !== 'number') set(text); else if (text.trim() !== '') set(Number(text)); if (s.type === 'secret') setText(''); }}>
            <Input aria-label={s.name} type={s.type === 'secret' ? 'password' : s.type === 'number' ? 'number' : 'text'} min={s.min} max={s.max} step="any" placeholder={s.type === 'secret' && value ? 'Is set' : ''} value={text} onChange={(e) => setText(e.target.value)} />
            <Button type="submit" size="sm" variant="outline">Save</Button>
            {s.type === 'secret' && value === true && <Button type="button" size="sm" variant="ghost" onClick={() => set(null)}>Remove</Button>}
          </form>
        )}
        {s.about && <small>{s.about}</small>}
        {error && <p role="alert" className="mgr-needs">{error}</p>}
      </div>
    );
  }

  function Fields({ f }: { f: FeatureInfo }) {
    const values = useLive(v.base.settings)[f.id] ?? {};
    const at = useLive(v.app.profile);
    const all = useLive(v.profiles);
    const shown = f.settings.filter((s) => s.id in values && (!s.when || values[s.when.id] === s.when.is));
    const group = (title: string | null, settings: Setting[]) =>
      settings.length > 0 && (
        <>
          {title && <h3>{title}</h3>}
          {settings.map((s) => <Field key={`${at} ${s.id}`} feature={f.id} setting={s} value={values[s.id]!} />)}
        </>
      );
    return (
      <>
        {group(null, shown.filter((s) => !s.per))}
        {group(all.length > 1 ? `In the profile ${all.find((p) => p.id === at)?.name}` : null, shown.filter((s) => s.per))}
      </>
    );
  }

  /** Which login this profile works with. The page of profiles has the rest: more than one, new ones, and names. */
  function MainLogin({ id }: { id: string }) {
    const known = useLive(v.base.logins);
    const at = useLive(v.app.profile);
    const [error, setError] = useState<string | null>(null);
    const main = known?.uses[at]?.[id]?.main;
    if (!known || !main) return null;
    return (
      <div className="mgr-field">
        <span className="mgr-name">Login</span>
        <div role="group" aria-label="Login of this profile">
          <Select value={main} options={known.logins.filter((l) => l.feature === id).map((l) => ({ value: l.id, label: l.name }))} onValueChange={(login) => void v.base.call('base.logins.use', { id: login, profile: at, as: 'main' }).then(() => setError(null), (e: Error) => setError(e.message))} />
        </div>
        <small>New chats have it. Logins are added and removed under Profiles.</small>
        {error && <p role="alert" className="mgr-needs">{error}</p>}
      </div>
    );
  }

  /** Undefined while it is being asked. `again` is anything after which to look again. */
  function useAccount(agent: AgentInfo | undefined, again: string): Account | null | undefined {
    const connected = useLive(v.connected);
    const at = useLive(v.app.profile);
    const [found, setFound] = useState<{ of: string; account: Account | null } | null>(null);
    const id = agent && !agent.missing ? agent.id : null;
    const of = `${at} ${id}`;
    useEffect(() => {
      if (!id || !connected) return;
      let late = false;
      void v.base.call<Account | null>('agents.account', { agent: id }).catch(() => null).then((account) => late || setFound({ of, account }));
      return () => void (late = true);
    }, [id, of, connected, again]);
    return found?.of === of ? found.account : undefined;
  }

  /** The same for every agent: its feature says how to ask and how to sign in. */
  function Login({ agent: { missing, install, oneLogin, signIn }, account, onEnd }: { agent: AgentInfo; account: Account | null | undefined; onEnd(): void }) {
    const shell = useLive(v.read(Shell));
    const [error, setError] = useState<string | null>(null);
    const own = useRef<HTMLDivElement>(null);
    const [copied, setCopied] = useState(false);
    if (missing) {
      return (
        <div ref={own} className="mgr-login" role="group" aria-label="Installation">
          <span>{missing}</span>
          {install && (shell ? <Button size="sm" variant="outline" title={install} onClick={() => void shell.value.run(install).then(() => v.base.call('base.look')).then(onEnd, (e: Error) => setError(e.message))}>Install</Button> : <code>{install}</code>)}
          {error && <p role="alert" className="mgr-needs">{error}</p>}
        </div>
      );
    }
    if (!signIn && !account) return null;
    const run = () =>
      void shell!.value.run(signIn!).then(() => {
        onEnd();
        own.current?.scrollIntoView({ block: 'nearest' });
      }, (e: Error) => setError(e.message));
    return (
      <div ref={own} className="mgr-login" role="group" aria-label="Login">
        <span className="mgr-name">Account</span>
        <span data-out={account?.signedIn === false}>
          {account === undefined ? 'Looking who is signed in…' : account === null ? 'Not known whether somebody is signed in' : !account.signedIn ? 'Nobody is signed in' : account.name ? `Signed in: ${account.name}` : 'Signed in'}
        </span>
        {signIn && account !== undefined && (shell ? (
          <Button size="sm" variant={account?.signedIn ? 'ghost' : 'outline'} onClick={run}>{account?.signedIn ? 'Sign in again' : 'Sign in'}</Button>
        ) : !account?.signedIn && (
          <>
            <code>{signIn}</code>
            <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard.writeText(signIn).then(() => setCopied(true), (e: Error) => setError(e.message))}>{copied ? 'Copied' : 'Copy'}</Button>
            {!oneLogin && <small>In a terminal outside of Vibeness, this signs in for the computer and not for a profile.</small>}
          </>
        ))}
        {error && <p role="alert" className="mgr-needs">{error}</p>}
      </div>
    );
  }

  /** What the user has to do about it, or null. The switch says whether it is on. */
  function troubleOf(f: FeatureInfo, error: string | null, agent: AgentInfo | undefined, account: Account | null | undefined): string | null {
    if (f.needs === 'new') return 'Waits for you to look at it';
    if (f.needs === 'broken') return 'Does not build';
    if (error) return 'Does not work';
    if (f.needs === 'changed') return 'Has changed; the approved version runs';
    if (f.paused) return 'Not running in safe mode';
    if (!f.on) return null;
    if (agent?.missing) return 'Not installed';
    return account?.signedIn === false ? 'Not signed in' : null;
  }

  function Row({ f, error }: { f: FeatureInfo; error: string | null }) {
    const settings = JSON.stringify([useLive(v.base.settings)[f.id], useLive(v.base.logins)?.uses[useLive(v.app.profile)]?.[f.id]?.main]);
    const agents = useLive(v.agents).filter((a) => a.id.split('.')[0] === f.id);
    const [adds, setAdds] = useState<Array<{ point: string; key: string }> | null>(null);
    // What needs the user is open by itself.
    const [chosen, setOpen] = useState<boolean | null>(null);
    const open = chosen ?? (error !== null || f.needs !== null || f.paused);
    const [refused, setRefused] = useState<string | null>(null);
    const [ended, setEnded] = useState(0);
    const isGuest = f.origin !== 'release' && !f.customized;
    const everyone = useLive(v.base.features);
    const rooms = useLive(v.base.rooms).filter((r) => isGuest && r.features.includes(f.id));
    const account = useAccount(agents[0], `${settings} ${open} ${ended}`);
    const trouble = troubleOf(f, error, agents[0], account);
    const act = (name: string, args = {}) =>
      void v.base.call(`features.${name}`, { id: f.id, ...args }).then(() => setRefused(null), (e: Error) => setRefused(e.message));
    const about = [f.description, account?.name].filter(Boolean).join(' · ');
    return (
      <tbody data-feature={f.id}>
        <tr className="mgr-row" data-open={open} onClick={() => setOpen(!open)}>
          <td className="mgr-mark">{agents[0] && <AgentMark agent={agents[0]} size={16} />}</td>
          <td>
            <span className="mgr-title">
              <button type="button" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>{f.name}</button>
              {f.origin !== 'release' && <Badge variant="accent">{f.customized ? 'Your copy' : f.origin === 'project' ? 'Project' : 'Yours'}</Badge>}
            </span>
          </td>
          <td className="mgr-about" data-trouble={trouble !== null} title={trouble ?? about}>{trouble ?? about}</td>
          <td className="mgr-on" onClick={(e) => e.stopPropagation()}>{!f.required && f.needs !== 'new' && <Switch aria-label={f.name} checked={f.on} onCheckedChange={(on) => act('set', { on })} />}</td>
          <td className="mgr-chevron"><ChevronRight size={14} aria-hidden="true" /></td>
        </tr>
        {refused && <tr><td /><td colSpan={4}><p role="alert" className="mgr-needs">{refused}</p></td></tr>}
        {open && (
          <tr className="mgr-more">
            <td />
            <td colSpan={4}>
              <div className="mgr-inside">
                <p>{f.description}</p>
                {isGuest && <About f={f} />}
                {isGuest && f.needs === 'new' && <p>A feature can do whatever you can: read your files, run programs, use your logins. Approve only what you know or have read.</p>}
                {isGuest && f.fragile && <p>Uses parts of Vibeness that may change, so it may stop working with the next version.</p>}
                {f.paused && <p className="mgr-needs">Not running in safe mode</p>}
                {f.needs && f.needs !== 'broken' && <p className="mgr-needs">{NEEDS[f.needs]}</p>}
                {error && <pre role="alert">{error}</pre>}
                {agents.some((a) => !a.missing) && <MainLogin id={f.id} />}
                {agents.map((a) => <Login key={a.id} agent={a} account={account} onEnd={() => setEnded((n) => n + 1)} />)}
                <Fields f={f} />
                {rooms.map((r) => {
                  const isUsed = r.features[0] === f.id;
                  const name = ROOMS[r.point] ?? r.point;
                  const next = everyone.find((other) => other.id === r.features[1]);
                  return (
                    <p key={r.point} className="mgr-room">
                      <span>{isUsed ? `Is used for ${name}` : `Can be used for ${name}`}</span>
                      <Button size="sm" variant="outline" onClick={() => void v.base.call('features.choose', { pick: { [r.point]: isUsed ? r.features[1]! : f.id } }).then(() => setRefused(null), (e: Error) => setRefused(e.message))}>{!isUsed ? 'Use this one' : next?.origin === 'release' ? 'Use that of Vibeness' : `Use ${next?.name ?? 'the other one'}`}</Button>
                    </p>
                  );
                })}
                {adds && <p className="mgr-adds">{adds.length ? adds.map((a) => a.point).join(' · ') : 'Adds nothing in the core'}</p>}
                <footer>
                  {f.offered && <Button size="sm" variant="primary" onClick={() => act('accept', { origin: f.origin, hash: f.offered })}>{f.needs === 'new' ? 'Approve' : 'Use the change'}</Button>}
                  {f.origin === 'release' && !f.customized && <Button size="sm" variant="outline" title="Makes a copy of its code that is yours to change" onClick={() => act('customize')}>Customize</Button>}
                  {f.customized && <Button size="sm" variant="outline" onClick={() => act('restore')}>Back to the original</Button>}
                  <Button size="sm" variant="ghost" onClick={() => void (adds ? setAdds(null) : v.base.call<typeof adds>('features.adds', { id: f.id }).then(setAdds))}>Details</Button>
                </footer>
              </div>
            </td>
          </tr>
        )}
      </tbody>
    );
  }

  function View() {
    const all = useLive(v.base.features);
    const failed = useLive(v.base.failed);
    const safe = useLive(v.base.safe);
    const agents = useLive(v.agents);
    const at = useLive(v.app.profile);
    const profile = useLive(v.profiles).find((p) => p.id === at)?.name;
    const [filter, setFilter] = useState<Filter>('all');
    const [query, setQuery] = useState('');
    // One that is off adds no agent, and should not go elsewhere for that.
    const known = useRef(new Set<string>());
    for (const a of agents) known.current.add(a.id.split('.')[0]!);
    const isAgent = (f: FeatureInfo) => known.current.has(f.id);
    const shown = all.filter(
      (f) =>
        `${f.name} ${f.description}`.toLowerCase().includes(query.toLowerCase()) &&
        (filter === 'all' || (filter === 'mine' ? f.origin !== 'release' : f.needs !== null || troubles(f, failed) !== null)),
    );
    const list = (title: string, features: FeatureInfo[]) =>
      features.length > 0 && (
        <table aria-label={title}>
          <colgroup><col className="mgr-col-mark" /><col className="mgr-col-name" /><col className="mgr-col-about" /><col className="mgr-col-on" /><col className="mgr-col-chevron" /></colgroup>
          <thead><tr><th colSpan={2}>{title}</th><th /><th>{title === 'Parts of the window' ? '' : 'On'}</th><th /></tr></thead>
          {features.map((f) => <Row key={f.id} f={f} error={troubles(f, failed)} />)}
        </table>
      );
    return (
      <div className="mgr">
        <header>
          <h1>Features</h1>
          <p>Agents and everything else of Vibeness. What has to do with logins holds for the profile <strong>{profile}</strong>.</p>
        </header>
        <div className="mgr-top">
          <Input aria-label="Find a feature" placeholder="Find a feature" value={query} onChange={(e) => setQuery(e.target.value)} />
          <div className="mgr-filters">{FILTERS.map(([id, name]) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{name}</button>)}</div>
        </div>
        {safe && (
          <p role="note" className="mgr-safe">
            Vibeness did not start with your features. Turn off the one that is to blame, then try again.
            <Button size="sm" variant="outline" onClick={() => void v.base.call('core.restart')}>Leave safe mode</Button>
          </p>
        )}
        {list('Agents', shown.filter(isAgent))}
        {list('Features', shown.filter((f) => !isAgent(f) && !f.required))}
        {list('Parts of the window', shown.filter((f) => !isAgent(f) && f.required))}
        {shown.length === 0 && <p>Nothing here.</p>}
      </div>
    );
  }
  v.add(Page, { title: 'Features', icon: Blocks, render: View }, { name: 'page' });
  v.add(MessageFooter, madeCards(v), { name: 'made', order: -10 });
});
