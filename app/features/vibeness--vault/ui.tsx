import { Button, Input, Select } from '@vibeness/ui';
import { KeyRound, Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { AboveComposer, ChatMark, feature, hostOf, Page, useLive, type Chat, type ChatSummary, type VaultInfo } from '@vibeness/sdk/window/internal';
import { readRequests, requestPart } from './request.tsx';
import { SecretInput } from './secret-input.tsx';
import './vault.css';

const NEW = ' new';
const day = (at: number) => new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** The secrets of the user: here they are entered and replaced, and never shown again. At a chat, agents ask for one in a file. */
export default feature((v) => {
  const requests = v.live<unknown>('requests');
  const RequestCard = requestPart(v);

  function Asks({ chat }: { chat: Chat | null }) {
    const all = readRequests(useLive(requests));
    if (!chat) return null;
    const host = hostOf(chat.id);
    const own = all.filter((r) => r.state === 'waits' && (host === null ? r.chat : `${host}~${r.chat}`) === chat.id);
    const [first] = own;
    // One at a time: if another moved up under the pointer, it would be allowed by a click for this one.
    return first ? <RequestCard key={JSON.stringify(first)} request={first} host={host} more={own.length - 1} /> : null;
  }
  function Mark({ chat }: { chat: ChatSummary }) {
    const all = readRequests(useLive(requests));
    if (hostOf(chat.id) !== null || !all.some((r) => r.state === 'waits' && r.chat === chat.id)) return null;
    return <span className="vault-mark" role="img" aria-label="Asks for a secret" title="The agent asks for a secret"><KeyRound size={12} /></span>;
  }

  // ── The page ──

  /** One line: its name, when it was entered, and what can be done. */
  function Line({ vault, name, at, others, failed }: { vault: string; name: string; at: number; others: string[]; failed(e: Error): void }) {
    const [now, setNow] = useState<'replace' | 'remove' | null>(null);
    const [value, setValue] = useState('');
    const done = () => { setNow(null); setValue(''); };
    return (
      <li aria-label={name}>
        <div className="vault-line">
          <code title={name}>{name}</code>
          <time>{day(at)}</time>
          <Button type="button" size="sm" variant="ghost" onClick={() => setNow(now === 'replace' ? null : 'replace')}>Replace</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setNow(now === 'remove' ? null : 'remove')}>Delete</Button>
        </div>
        {now === 'replace' && (
          <form className="vault-more" onSubmit={(e) => { e.preventDefault(); void v.base.call('base.vaults.set', { id: vault, name, value }).then(done, failed); }}>
            <SecretInput autoFocus aria-label={`New value of ${name}`} placeholder="New value" value={value} onValue={setValue} />
            <Button type="button" size="sm" variant="ghost" onClick={done}>Cancel</Button>
            <Button type="submit" size="sm" variant="primary" disabled={value === ''}>Replace</Button>
          </form>
        )}
        {now === 'remove' && (
          <div className="vault-more" role="alertdialog" aria-label={`Delete ${name}`}>
            <p>Delete {name}{others.length > 0 && `, also for ${others.join(', ')}`}? Files that have it stay as they are. This cannot be undone.</p>
            <Button type="button" size="sm" variant="ghost" onClick={done}>Keep</Button>
            <Button type="button" size="sm" variant="destructive" onClick={() => void v.base.call('base.vaults.forget', { id: vault, name }).catch(failed)}>Delete</Button>
          </div>
        )}
      </li>
    );
  }

  function Secrets({ vault, others, failed }: { vault: VaultInfo; others: string[]; failed(e: Error): void }) {
    const [name, setName] = useState('');
    const [value, setValue] = useState('');
    const has = vault.secrets.some((s) => s.name === name.trim());
    const add = (e: FormEvent) => {
      e.preventDefault();
      void v.base.call('base.vaults.set', { id: vault.id, name, value }).then(() => { setName(''); setValue(''); }, failed);
    };
    return (
      <>
        <form className="vault-add" aria-label="Add a secret" onSubmit={add}>
          <Input aria-label="Name" autoComplete="off" spellCheck={false} placeholder="Name, such as STRIPE_KEY" value={name} onChange={(e) => setName(e.target.value.replace(/[\s-]/g, '_'))} />
          <SecretInput aria-label="Value" placeholder="Value" value={value} onValue={setValue} />
          <Button type="submit" variant="primary" disabled={!name.trim() || value === '' || has}><Plus size={13} /> Add</Button>
        </form>
        {has && <p className="vault-note">{name.trim()} is there already. Replace it below.</p>}
        {vault.secrets.length > 0 ? (
          <ul className="vault-list">{vault.secrets.map((s) => <Line key={s.id} vault={vault.id} name={s.name} at={s.at} others={others} failed={failed} />)}</ul>
        ) : (
          <p className="vault-none">Nothing in here yet. Add a key now, or enter it when an agent asks for it.</p>
        )}
      </>
    );
  }

  /** Which one the profile has: one of others, or a new one. */
  function Which({ vault, all, profile, usersOf, failed }: { vault: VaultInfo; all: VaultInfo[]; profile: string; usersOf(vault: string): string[]; failed(e: Error): void }) {
    const [doing, setDoing] = useState<'new' | 'rename' | null>(null);
    const [name, setName] = useState('');
    const profiles = useLive(v.profiles);
    /** They may be called the same as a profile that has another one. */
    const labelOf = (one: VaultInfo) => {
      const users = usersOf(one.id).filter((id) => id !== profile).flatMap((id) => profiles.find((p) => p.id === id)?.name ?? []);
      return users.length > 0 ? one.id === vault.id ? `${one.name} · also in ${users.join(', ')}` : `${one.name} · ${users.join(', ')}` : one.id === vault.id ? one.name : `${one.name} · not used`;
    };
    const begin = (what: 'new' | 'rename') => { setDoing(what); setName(what === 'new' ? '' : vault.name); };
    const save = async () => {
      if (doing === 'rename') await v.base.call('base.vaults.rename', { id: vault.id, name });
      else await v.base.call('base.vaults.use', { id: await v.base.call<string>('base.vaults.add', { name }), profile });
      setDoing(null);
    };
    if (doing) {
      return (
        <form className="vault-which" onSubmit={(e) => { e.preventDefault(); void save().catch(failed); }}>
          <Input autoFocus aria-label="Name of the vault" placeholder="Name, such as Work" value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="button" size="sm" variant="ghost" onClick={() => setDoing(null)}>Cancel</Button>
          <Button type="submit" size="sm" variant="primary" disabled={!name.trim()}>{doing === 'new' ? 'Create' : 'Rename'}</Button>
        </form>
      );
    }
    return (
      <div className="vault-which" role="group" aria-label="Vault of this profile">
        <Select value={vault.id} options={[...all.map((one) => ({ value: one.id, label: labelOf(one) })), { value: NEW, label: 'New vault…' }]} onValueChange={(id) => (id === NEW ? begin('new') : void v.base.call('base.vaults.use', { id, profile }).catch(failed))} />
        <Button type="button" size="sm" variant="ghost" onClick={() => begin('rename')}>Rename</Button>
      </div>
    );
  }

  function View() {
    const known = useLive(v.base.vaults);
    const at = useLive(v.app.profile);
    const profiles = useLive(v.profiles);
    const [error, setError] = useState<{ of: string; text: string } | null>(null);
    const vault = known?.vaults.find((one) => one.id === known.uses[at]);
    if (known?.problem) return <div className="vault"><h1>Vault</h1><p role="alert" className="vault-error">{known.problem}</p></div>;
    if (!known || !vault) return null;
    const failed = (e: Error) => setError({ of: vault.id, text: e.message });
    const nameOf = (id: string) => profiles.find((p) => p.id === id)?.name;
    const usersOf = (vault: string) => Object.entries(known.uses).filter(([, id]) => id === vault).map(([profile]) => profile);
    const others = usersOf(vault.id).filter((profile) => profile !== at).flatMap((profile) => nameOf(profile) ?? []);
    const unused = known.vaults.filter((one) => !Object.values(known.uses).includes(one.id));
    return (
      <div className="vault">
        <header>
          <h1>Vault</h1>
          <p>Keys and passwords for your projects. When an agent needs one, it asks, and you allow it for one file. Vibeness never shows a value again and puts none into a chat, but an agent can read the files that you allow.</p>
        </header>
        <div className="vault-used">
          <span>Vault of the profile {nameOf(at)}</span>
          <Which key={vault.id} vault={vault} all={known.vaults} profile={at} usersOf={usersOf} failed={failed} />
          <p>{others.length > 0 ? `${others.join(', ')} ${others.length > 1 ? 'have' : 'has'} it, too: what you change here changes there.` : 'Another choice applies at once.'}</p>
        </div>
        {error?.of === vault.id && <p role="alert" className="vault-error">{error.text}</p>}
        <Secrets key={`secrets of ${vault.id}`} vault={vault} others={others} failed={failed} />
        {unused.length > 0 && (
          <section aria-label="Not used by any profile">
            <h2>Not used by any profile</h2>
            <ul className="vault-list">{unused.map((one) => <Unused key={one.id} vault={one} failed={failed} />)}</ul>
          </section>
        )}
      </div>
    );
  }
  function Unused({ vault, failed }: { vault: VaultInfo; failed(e: Error): void }) {
    const [asks, setAsks] = useState(false);
    const count = vault.secrets.length;
    const remove = () => void v.base.call('base.vaults.remove', { id: vault.id }).catch(failed);
    return (
      <li aria-label={vault.name}>
        <div className="vault-line">
          <span>{vault.name}</span>
          <time>{count === 0 ? 'Empty' : count === 1 ? '1 secret' : `${count} secrets`}</time>
          <Button type="button" size="sm" variant="ghost" onClick={() => (count > 0 ? setAsks(true) : remove())}>Delete</Button>
        </div>
        {asks && (
          <div className="vault-more" role="alertdialog" aria-label={`Delete ${vault.name}`}>
            <p>Delete “{vault.name}” with {count === 1 ? 'its secret' : `its ${count} secrets`}? This cannot be undone.</p>
            <Button type="button" size="sm" variant="ghost" onClick={() => setAsks(false)}>Keep</Button>
            <Button type="button" size="sm" variant="destructive" onClick={remove}>Delete</Button>
          </div>
        )}
      </li>
    );
  }

  v.add(Page, { title: 'Vault', icon: KeyRound, render: View }, { name: 'page', order: 2 });
  v.add(AboveComposer, Asks, { order: -5 });
  v.add(ChatMark, Mark);
});
