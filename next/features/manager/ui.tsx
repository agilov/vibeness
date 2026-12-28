import { Badge, Button, Input, Select, Switch } from '@vibeness/ui';
import { Blocks } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { feature, useLive, type Account, type AgentInfo, type FeatureInfo, type Setting, type Value } from '@vibeness/sdk/window';
import { Page } from '@features/desktop';
import { Shell } from '@features/terminal';
import './manager.css';

type Filter = 'all' | 'mine' | 'attention';
const FILTERS: Array<[Filter, string]> = [['all', 'All'], ['mine', 'Mine'], ['attention', 'Needs attention']];
const NEEDS = { new: 'New, waits for you to look at it', changed: 'The files have changed; the approved version runs', broken: 'Does not build' };

export default feature((v) => {
  const troubles = (f: FeatureInfo, failed: Record<string, string>) => f.error ?? failed[f.id] ?? null;

  /** Drawn for every feature in the same way: a feature only declares what can be set. */
  function Field({ feature: id, setting: s, value }: { feature: string; setting: Setting; value: Value }) {
    const [error, setError] = useState<string | null>(null);
    const [text, setText] = useState(s.type === 'secret' ? '' : String(value));
    const set = (next: Value | null) => void v.base.call('settings.set', { feature: id, name: s.id, value: next }).then(() => setError(null), (e: Error) => setError(e.message));
    return (
      <div className="mgr-field">
        <span>{s.name}{s.about && <small>{s.about}</small>}</span>
        {s.type === 'switch' ? (
          <Switch aria-label={s.name} checked={value === true} onCheckedChange={set} />
        ) : s.type === 'choice' ? (
          <div role="group" aria-label={s.name}>
            <Select value={String(value)} options={s.choices!.map((c) => ({ value: c.id, label: c.name }))} onValueChange={set} />
          </div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); set(text); if (s.type === 'secret') setText(''); }}>
            <Input aria-label={s.name} type={s.type === 'secret' ? 'password' : 'text'} placeholder={s.type === 'secret' && value ? 'Is set' : ''} value={text} onChange={(e) => setText(e.target.value)} />
            <Button type="submit" size="sm" variant="outline">Save</Button>
            {s.type === 'secret' && value === true && <Button type="button" size="sm" variant="ghost" onClick={() => set(null)}>Remove</Button>}
          </form>
        )}
        {error && <p role="alert" className="mgr-needs">{error}</p>}
      </div>
    );
  }

  function Fields({ f }: { f: FeatureInfo }) {
    const values = useLive(v.base.settings)[f.id] ?? {};
    const at = useLive(v.app.profile);
    const all = useLive(v.base.profiles);
    const shown = f.settings.filter((s) => s.id in values && (!s.when || values[s.when.id] === s.when.is));
    const group = (title: string | null, settings: Setting[]) =>
      settings.length > 0 && (
        <>
          {title && <h3>{title}</h3>}
          {settings.map((s) => <Field key={`${at} ${s.id}`} feature={f.id} setting={s} value={values[s.id]!} />)}
        </>
      );
    return (
      <div className="mgr-fields">
        {group(null, shown.filter((s) => !s.per))}
        {group(all.length > 1 ? `In the profile ${all.find((p) => p.id === at)?.name}` : null, shown.filter((s) => s.per))}
      </div>
    );
  }

  /** The same for every agent: its feature says how to ask and how to sign in. `again` is anything after which to look again. */
  function Login({ agent: { id, missing, oneLogin, signIn }, again }: { agent: AgentInfo; again: string }) {
    const shell = useLive(v.read(Shell));
    const connected = useLive(v.base.connected);
    // Undefined while it is being asked.
    const [account, setAccount] = useState<Account | null | undefined>(undefined);
    const [error, setError] = useState<string | null>(null);
    const [ended, setEnded] = useState(0);
    const own = useRef<HTMLDivElement>(null);
    const [copied, setCopied] = useState(false);
    useEffect(() => {
      if (missing || !connected) return;
      let late = false;
      const set = (found: Account | null, reason: string | null) => {
        if (late) return;
        setAccount(found);
        setError(reason);
      };
      void v.base.call<Account | null>('agents.account', { agent: id }).then((found) => set(found, null), (e: Error) => set(null, e.message));
      return () => void (late = true);
    }, [id, missing, connected, again, ended]);
    if (missing) return <p className="mgr-login">{missing}</p>;
    if (!signIn && !account) return null;
    const run = () =>
      void shell!.value.run(signIn!).then(() => {
        setEnded((n) => n + 1);
        // The drawer may cover it.
        own.current?.scrollIntoView({ block: 'nearest' });
      }, (e: Error) => setError(e.message));
    return (
      <div ref={own} className="mgr-login" role="group" aria-label="Login">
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

  function Row({ f, error }: { f: FeatureInfo; error: string | null }) {
    const at = useLive(v.app.profile);
    const settings = JSON.stringify(useLive(v.base.settings)[f.id]);
    const agents = useLive(v.base.agents).filter((a) => a.id.split('.')[0] === f.id);
    const [adds, setAdds] = useState<Array<{ point: string; key: string }> | null>(null);
    const [open, setOpen] = useState(false);
    const [refused, setRefused] = useState<string | null>(null);
    const act = (name: string, args = {}) =>
      void v.base.call(`features.${name}`, { id: f.id, ...args }).then(() => setRefused(null), (e: Error) => setRefused(e.message));
    return (
      <li data-feature={f.id}>
        <div className="mgr-text">
          <b>{f.name}</b>
          {f.origin !== 'release' && <Badge variant="accent">{f.customized ? 'Your copy' : f.origin === 'project' ? 'Project' : 'Yours'}</Badge>}
          <p>{f.description}</p>
          {f.paused && <p className="mgr-needs">Not running in safe mode</p>}
          {f.needs && f.needs !== 'broken' && <p className="mgr-needs">{NEEDS[f.needs]}</p>}
          {refused && <p role="alert" className="mgr-needs">{refused}</p>}
          {error && <pre role="alert">{error}</pre>}
          {agents.map((a) => <Login key={`${at} ${a.id}`} agent={a} again={`${settings} ${open}`} />)}
          {open && f.settings.length > 0 && <Fields f={f} />}
          {adds && <p className="mgr-adds">{adds.length ? adds.map((a) => a.point).join(' · ') : 'Adds nothing in the core'}</p>}
        </div>
        <div className="mgr-actions">
          {f.offered && <Button size="sm" variant="primary" onClick={() => act('accept', { origin: f.origin, hash: f.offered })}>{f.needs === 'new' ? 'Approve' : 'Use the change'}</Button>}
          {f.origin === 'release' && !f.customized && <Button size="sm" variant="ghost" onClick={() => act('customize')}>Customize</Button>}
          {f.customized && <Button size="sm" variant="ghost" onClick={() => act('restore')}>Back to the original</Button>}
          {f.settings.length > 0 && <Button size="sm" variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>Settings</Button>}
          <Button size="sm" variant="ghost" onClick={() => void (adds ? setAdds(null) : v.base.call<typeof adds>('features.adds', { id: f.id }).then(setAdds))}>Details</Button>
          {f.required ? <span className="mgr-required">Always on</span> : f.needs !== 'new' && <Switch aria-label={f.name} checked={f.on} onCheckedChange={(on) => act('set', { on })} />}
        </div>
      </li>
    );
  }

  function View() {
    const all = useLive(v.base.features);
    const failed = useLive(v.base.failed);
    const safe = useLive(v.base.safe);
    const [filter, setFilter] = useState<Filter>('all');
    const [query, setQuery] = useState('');
    const shown = all.filter(
      (f) =>
        `${f.name} ${f.description}`.toLowerCase().includes(query.toLowerCase()) &&
        (filter === 'all' || (filter === 'mine' ? f.origin !== 'release' : f.needs !== null || troubles(f, failed) !== null)),
    );
    const list = (title: string, features: FeatureInfo[]) =>
      features.length > 0 && (
        <section>
          <h2>{title}</h2>
          <ul>{features.map((f) => <Row key={f.id} f={f} error={troubles(f, failed)} />)}</ul>
        </section>
      );
    return (
      <div className="mgr">
        <div className="mgr-top">
          <Input aria-label="Find a feature" placeholder="Find a feature" value={query} onChange={(e) => setQuery(e.target.value)} />
          {FILTERS.map(([id, name]) => <Button key={id} size="sm" variant={filter === id ? 'secondary' : 'ghost'} aria-pressed={filter === id} onClick={() => setFilter(id)}>{name}</Button>)}
        </div>
        {safe && (
          <p role="note" className="mgr-safe">
            Vibeness did not start with your features. Turn off the one that is to blame, then try again.
            <Button size="sm" variant="outline" onClick={() => void v.base.call('core.restart')}>Leave safe mode</Button>
          </p>
        )}
        {list('Features', shown.filter((f) => !f.required))}
        {list('Parts of the window', shown.filter((f) => f.required))}
        {shown.length === 0 && <p>Nothing here.</p>}
      </div>
    );
  }
  v.add(Page, { title: 'Features', icon: Blocks, render: View }, { name: 'page' });
});
