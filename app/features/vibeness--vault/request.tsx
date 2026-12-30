import { Button, Input, Select } from '@vibeness/ui';
import { KeyRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLive, type WindowApi } from '@vibeness/sdk/window/internal';
import { SecretInput } from './secret-input.tsx';
import type { Request } from './types.ts';

const ENTER = ' enter';
/** Nobody has read a card before. So a click that was meant for what was there a moment ago allows nothing. */
const READ_AFTER_MS = 1_000;
const isText = (value: unknown): value is string => typeof value === 'string';

/** They may come from another computer: whatever is not as it should be is left out. */
export const readRequests = (value: unknown): Request[] =>
  (Array.isArray(value) ? value : []).filter((r): r is Request => typeof r === 'object' && r !== null && [r.id, r.chat, r.secret, r.name, r.file, r.folder, r.why, r.state].every(isText) && [r.isNew, r.isChange, r.isOpen].every((is) => typeof is === 'boolean') && typeof r.at === 'number');

/**
 * What an agent asks for, and what comes of it. The user sees all of it before anything is written. A host may change a request
 * whenever it likes, so `key` has to be all of it: another one is another card, without what was entered.
 */
export function requestPart(v: WindowApi) {
  return function RequestCard({ request: r, host, more }: { request: Request; host: string | null; more: number }) {
    const known = useLive(v.base.vaults);
    const profile = useLive(v.app.profile);
    const hosts = useLive(v.base.hosts);
    const vault = known?.vaults.find((one) => one.id === known.uses[profile]);
    const names = vault?.secrets.map((s) => s.name) ?? [];
    const [picked, setPicked] = useState<string | null>(null);
    const [value, setValue] = useState('');
    const [called, setCalled] = useState(r.secret);
    const [isBusy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [isRead, setRead] = useState(false);
    useEffect(() => {
      const timer = setTimeout(() => setRead(true), READ_AFTER_MS);
      return () => clearTimeout(timer);
    }, []);
    if (!vault) return null;
    const asked = names.find((n) => n === r.secret) ?? names.find((n) => n.toLowerCase() === r.secret.toLowerCase());
    const from = picked !== null && (picked === ENTER || names.includes(picked)) ? picked : (asked ?? ENTER);
    const isEntered = from === ENTER;
    // The one in the vault may be for another place, so it stays.
    const isOnlyHere = isEntered && names.includes(called.trim());
    const where = host === null ? null : (hosts.find((h) => h.id === host)?.name ?? 'a remote host');
    const act = (work: Promise<unknown>) => {
      setBusy(true);
      setError(null);
      void work.catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
    };
    const allow = () => act(v.call('allow', { host, id: r.id, file: r.file, name: r.name, isNew: r.isNew, isChange: r.isChange, isOpen: r.isOpen, secret: isEntered ? called.trim() : from, ...(isEntered && { value }) }, null).then(() => setValue('')));
    const canAllow = isRead && !isBusy && !(isEntered && (value === '' || !called.trim()));
    return (
      <form className="vault-ask" role="group" aria-label={`${r.name} for ${r.file}`} onSubmit={(e) => { e.preventDefault(); if (canAllow) allow(); }}>
        <header><KeyRound size={15} /><h3>Put {isEntered ? 'a secret' : `“${from}”`} into <code>{r.file}</code> as <code>{r.name}</code>?</h3></header>
        <p className="vault-why">{r.why}</p>
        <dl>
          <dt>File</dt>
          <dd><code>{r.folder}/{r.file}</code>{where && ` on ${where}`}<small data-strong={r.isChange}>{r.isNew ? 'A new file' : r.isChange ? `Replaces the present value of ${r.name} in this file` : 'One line is added'}{r.isOpen && '. It goes into .gitignore, too, so that git does not commit it'}</small></dd>
          <dt>{!isEntered ? `From vault ${vault.name}` : 'Secret'}</dt>
          <dd role="group" aria-label="Secret">
            {names.length > 0 && !asked && <small>The agent asks for “{r.secret}”, which is not in the vault</small>}
            {names.length > 0 && <Select value={from} options={[...names.map((n) => ({ value: n, label: n })), { value: ENTER, label: 'Enter a value…' }]} onValueChange={setPicked} />}
            {isEntered && <SecretInput aria-label={`Value of ${r.name}`} placeholder={`Value of ${r.name}`} value={value} onValue={setValue} />}
            {isEntered && (
              <label>
                <span>Keep in the vault “{vault.name}” as</span>
                <Input value={called} maxLength={100} autoComplete="off" onChange={(e) => setCalled(e.target.value)} />
                <small data-strong={isOnlyHere}>{isOnlyHere ? 'There is one of this name, and it stays as it is. Give this one another name to keep both' : 'A name for you. The file gets the variable that the agent has chosen'}</small>
              </label>
            )}
          </dd>
        </dl>
        <p>The agent can read the value in this file afterwards.</p>
        <footer>
          {more > 0 && <small>{more} more after this</small>}
          <Button type="button" size="sm" variant="ghost" disabled={isBusy} onClick={() => act(v.call('refuse', { id: r.id }, host))}>Refuse</Button>
          <Button type="submit" size="sm" variant="primary" disabled={!canAllow}>{r.isChange ? 'Replace in file' : 'Write to file'}</Button>
        </footer>
        {error && <p role="alert" className="vault-error">{error}</p>}
      </form>
    );
  };
}
