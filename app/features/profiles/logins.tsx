import { Button, Input } from '@vibeness/ui';
import { Ellipsis, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AgentMark, FolderField, keepInView, Shell, useLive, usePopover, type Account, type AgentInfo, type LoginInfo, type WindowApi } from '@vibeness/sdk/window/internal';

/** A question may be longer than what was there before it. */
const inSight = (element: HTMLElement | null) => element?.scrollIntoView({ block: 'nearest' });

/** Which account an agent works with in this profile. A login belongs to no profile, so others may have it, too. See docs/ENTITIES.md. */
export function loginsPart(v: WindowApi) {
  /** Undefined while it is being asked. */
  function useAccount(agent: string, login: string, again: number): Account | null | undefined {
    const connected = useLive(v.connected);
    const [account, setAccount] = useState<Account | null>();
    useEffect(() => {
      if (!connected) return;
      let late = false;
      void v.base.call<Account | null>('agents.account', { agent, login }).catch(() => null).then((found) => late || setAccount(found));
      return () => void (late = true);
    }, [agent, login, connected, again]);
    return account;
  }

  function Row({ agent, login: l, profile, isMain, isOnly }: { agent: AgentInfo; login: LoginInfo; profile: string; isMain: boolean; isOnly: boolean }) {
    const shell = useLive(v.read(Shell));
    const [again, setAgain] = useState(0);
    const account = useAccount(agent.id, l.id, again);
    const [isOpen, setOpen] = useState(false);
    const [name, setName] = useState(l.name);
    const [asks, setAsks] = useState<{ text: string; denied?: boolean } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const act = (action: string, args: object = {}) => v.base.call(`base.logins.${action}`, { id: l.id, ...args }).then(() => setError(null), (e: Error) => setError(e.message));
    const remove = (sure: boolean) =>
      void v.base.call<{ removed: boolean; reasons: string[]; denied?: boolean }>('base.logins.remove', { id: l.id, sure }).then(({ removed, reasons, denied }) => removed || setAsks({ text: reasons.join(' '), denied }), (e: Error) => setError(e.message));
    const signIn = () => void shell!.value.run(agent.signIn!, l.id).then(() => setAgain((n) => n + 1), (e: Error) => setError(e.message));
    const said = account === undefined ? 'Looking…' : account === null ? 'Not known whether somebody is signed in' : account.signedIn ? (account.name ?? 'Signed in') : 'Not signed in';
    return (
      <li aria-label={`${agent.title}: ${l.name}`}>
        <div className="prof-login">
          <label title={isMain ? undefined : `Use it for new chats with ${agent.title}`}>
            <input type="radio" name={`login ${agent.id}`} checked={isMain} onChange={() => void act('use', { profile, as: 'main' })} />
            <span className="prof-login-name">{l.name}</span>
            <span className="prof-login-who" data-out={isMain && account?.signedIn === false} title={said}>{said}</span>
          </label>
          {agent.signIn && account !== undefined && !account?.signedIn && (shell ? <Button type="button" size="sm" variant={isMain ? 'outline' : 'ghost'} onClick={signIn}>Sign in</Button> : <code>{agent.signIn}</code>)}
          <button type="button" className="prof-login-more" aria-label={`More about ${l.name}`} aria-expanded={isOpen} onClick={() => { setOpen(!isOpen); setAsks(null); setName(l.name); }}><Ellipsis size={14} /></button>
        </div>
        {isOpen && (
          <div className="prof-login-inside">
            <form onSubmit={(e) => { e.preventDefault(); void act('rename', { name }); }}>
              <Input aria-label="Name of the login" value={name} onChange={(e) => setName(e.target.value)} />
              <Button type="submit" size="sm" variant="outline" disabled={!name.trim() || name.trim() === l.name}>Rename</Button>
            </form>
            {l.kind === 'computer' && <small className="prof-login-about">The one that {agent.title} has in your terminal, too.</small>}
            {l.folder && <small className="prof-login-folder">{l.folder}</small>}
            {asks ? (
              <div ref={inSight} role="alertdialog" aria-label={`Delete ${l.name}`} className="prof-login-asks">
                <p>{asks.text}</p>
                <Button type="button" size="sm" variant="ghost" onClick={() => setAsks(null)}>{asks.denied ? 'OK' : 'Keep'}</Button>
                {!asks.denied && <Button type="button" size="sm" variant="destructive" onClick={() => { setAsks(null); remove(true); }}>Delete</Button>}
              </div>
            ) : (
              <div className="prof-login-acts">
                {agent.signIn && account?.signedIn && shell && <Button type="button" size="sm" variant="ghost" onClick={signIn}>Sign in again</Button>}
                {!isOnly && <Button type="button" size="sm" variant="ghost" disabled={isMain} title={isMain ? 'Choose another login for new chats first' : 'The login stays, also for other profiles'} onClick={() => void act('use', { profile, as: null })}>Remove from this profile</Button>}
                {l.kind !== 'computer' && <Button type="button" size="sm" variant="ghost" onClick={() => remove(false)}>Delete login…</Button>}
              </div>
            )}
          </div>
        )}
        {error && <p role="alert" className="prof-login-error">{error}</p>}
      </li>
    );
  }

  /** One that is there already, or a new one. */
  function Add({ agent, profile, others }: { agent: AgentInfo; profile: string; others: LoginInfo[] }) {
    const { ref, isOpen, setOpen, close } = usePopover();
    const [kind, setKind] = useState<'own' | 'folder' | null>(null);
    const [name, setName] = useState('');
    const [folder, setFolder] = useState('');
    const [error, setError] = useState<string | null>(null);
    const use = (id: string) => v.base.call('base.logins.use', { id, profile, as: 'more' });
    const failed = (e: Error) => setError(e.message);
    const begin = (which: 'own' | 'folder') => {
      close();
      setKind(which);
      setName('');
      setFolder('');
      setError(null);
    };
    const add = async () => {
      await use(await v.base.call<string>('base.logins.add', { feature: agent.id.split('.')[0], name, ...(kind === 'folder' && { folder }) }));
      setKind(null);
    };
    return (
      <>
        {!kind && <div className="prof-login-add" ref={ref}>
          <button type="button" aria-expanded={isOpen} aria-label={`Add a login for ${agent.title}`} onClick={() => setOpen(!isOpen)}><Plus size={12} /> Add login</button>
          {isOpen && (
            <div ref={keepInView} className="prof-popover" role="menu" aria-label="Add a login">
              {others.length > 0 && <header>Existing logins</header>}
              {others.map((l) => <button key={l.id} type="button" role="menuitem" className="prof-choice" onClick={() => { close(); void use(l.id).then(() => setError(null), failed); }}>{l.name}</button>)}
              {others.length > 0 && <hr />}
              <button type="button" role="menuitem" className="prof-choice" onClick={() => begin('own')}>New login…</button>
              <button type="button" role="menuitem" className="prof-choice" onClick={() => begin('folder')}>Use an existing folder…</button>
            </div>
          )}
        </div>}
        {kind && (
          <form className="prof-login-new" aria-label={`New login for ${agent.title}`} onSubmit={(e) => { e.preventDefault(); void add().catch(failed); }}>
            <h4>New login for {agent.title}</h4>
            <Input autoFocus aria-label="Name" placeholder="Name, such as Work or Client" value={name} onChange={(e) => setName(e.target.value)} />
            {kind === 'folder' && <FolderField label="Folder of the login" value={folder} call={v.base.call} onChange={setFolder} />}
            <small>{kind === 'own' ? 'It has its own settings, skills and history. You sign in next.' : `A folder that ${agent.title} uses for its login already.`}</small>
            <div>
              <Button type="button" size="sm" variant="ghost" onClick={() => setKind(null)}>Cancel</Button>
              <Button type="submit" size="sm" variant="primary" disabled={!name.trim() || (kind === 'folder' && !folder)}>Add</Button>
            </div>
          </form>
        )}
        {error && <p role="alert" className="prof-login-error">{error}</p>}
      </>
    );
  }

  return function Logins({ profile, name }: { profile: string; name: string }) {
    const known = useLive(v.base.logins);
    const agents = useLive(v.agents).filter((a) => !a.missing);
    const uses = known?.uses[profile];
    if (!known || !uses) return null;
    const shown = agents.flatMap((agent) => {
      const own = uses[agent.id.split('.')[0]!];
      return own ? [{ agent, own }] : [];
    });
    const shared = agents.filter((a) => a.oneLogin);
    if (shown.length + shared.length === 0) return null;
    return (
      <section className="prof-logins" aria-labelledby="prof-logins">
        <header>
          <h2 id="prof-logins">Logins in {name}</h2>
          <p>New chats use the selected login, and existing chats keep theirs. Changes apply at once.</p>
        </header>
        {shown.map(({ agent, own }) => {
          const all = known.logins.filter((l) => l.feature === agent.id.split('.')[0]);
          return (
            <div key={agent.id} className="prof-agent" role="group" aria-label={`Logins of ${agent.title}`}>
              <h3><AgentMark agent={agent} size={14} /> {agent.title}</h3>
              <ul>{own.all.flatMap((id) => all.filter((l) => l.id === id)).map((l) => <Row key={l.id} agent={agent} login={l} profile={profile} isMain={l.id === own.main} isOnly={own.all.length === 1} />)}</ul>
              <Add agent={agent} profile={profile} others={all.filter((l) => !own.all.includes(l.id))} />
            </div>
          );
        })}
        {shared.length > 0 && <p>The same login in every profile: {shared.map((a) => a.title).join(', ')}.</p>}
      </section>
    );
  };
}
