import { Button, Input, Progress, Switch } from '@vibeness/ui';
import { Markdown } from '@vibeness/markdown';
import { CircleArrowUp, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { feature, Page, useLive } from '@vibeness/sdk/window/internal';
import { Top } from '@vibeness/sdk/window/preview';
import type { Now } from './state.ts';
import './update.css';

const PAGE = 'update.page';
const megabytes = (bytes: number) => `${Math.max(0.1, bytes / 1_000_000).toFixed(1)} MB`;

export default feature((v) => {
  const now = v.live<Now>('now');
  const act = (name: string, args = {}) => void v.call(name, args);

  function New({ offer, now: { doing, part, releases } }: { offer: NonNullable<Now['offer']>; now: Now }) {
    const { version, notes, unfit, link, application } = offer;
    // Vibeness starts again for it.
    const again = application?.needed === true;
    const trouble = again ? application.error : undefined;
    const ready = again ? application.ready && !trouble : offer.installed;
    const byHand = unfit !== null && !again;
    const size = again ? `${megabytes(application.size)} to download. Vibeness starts again for it.` : `${megabytes(offer.size)} on the disk`;
    const failure = releases?.passed[version];
    const update = (name: string, variant: 'primary' | 'ghost') => <Button variant={variant} disabled={doing !== null} onClick={() => act('update')}>{name}</Button>;
    // From a signed release, and still only an address of the web.
    const get = link && /^https?:\/\//.test(link) && <a className={`ds-btn ds-btn-md ${byHand ? 'ds-btn-primary' : 'ds-btn-ghost'}`} href={link} target="_blank" rel="noreferrer">Get the new application</a>;
    return (
      <section className="ds-card upd-card" data-new={!byHand} aria-label={`Version ${version}`}>
        <div className="upd-row">
          <div>
            <h2>Version {version} is there</h2>
            <p>{byHand ? 'It needs a newer application, and the one here cannot replace itself where it is.' : doing === 'changing' && again ? 'Vibeness closes now and opens again.' : !ready ? size : again ? 'Ready. Vibeness starts again for it: agents and terminals that are at work stop.' : 'Ready. Agents go on working while it takes over.'}</p>
          </div>
          {byHand ? get : trouble ? (
            <>
              {get}
              {update('Try again', 'primary')}
            </>
          ) : ready ? (
            <>
              {failure && update('Download again', 'ghost')}
              <Button variant="primary" loading={doing === 'changing'} disabled={doing !== null} onClick={() => act('use', { version })}>{failure ? 'Try again' : again ? 'Restart now' : 'Use it now'}</Button>
            </>
          ) : (
            doing !== 'loading' && update('Update', 'primary')
          )}
        </div>
        {doing === 'loading' && (part === null ? <p role="status">Downloading…</p> : <Progress value={part} label="Downloading" />)}
        {trouble && <p role="alert" className="upd-trouble">The new application could not take the place of this one: {trouble}</p>}
        {failure && <p role="alert" className="upd-trouble">It did not start here, so the version before was taken again: {failure}</p>}
        {notes && <div className="upd-notes"><Markdown text={notes} /></div>}
      </section>
    );
  }

  function Server({ value, usual }: { value: string; usual?: string }) {
    const [text, setText] = useState(value);
    useEffect(() => setText(value), [value]);
    const [error, setError] = useState<string | null>(null);
    return (
      <div className="upd-row">
        <div>Update server<small>Whatever it sends, only what Vibeness has signed is taken.{usual && ' Left empty, it is the releases on GitHub.'}</small></div>
        <form onSubmit={(e) => { e.preventDefault(); void v.base.call('settings.set', { feature: v.id, name: 'server', value: text.trim() }).then(() => setError(null), (e: Error) => setError(e.message)); }}>
          <Input aria-label="Update server" placeholder={usual ?? 'https://…'} value={text} onChange={(e) => setText(e.target.value)} />
          <Button type="submit" disabled={text.trim() === value}>Save</Button>
        </form>
        {error && <p role="alert" className="upd-trouble">{error}</p>}
      </div>
    );
  }

  function View() {
    const all = useLive(now);
    const { auto, server: own } = useLive(v.settings);
    const releases = all?.releases;
    if (!all || !releases) return <div className="upd"><h1>Updates</h1><p>{all?.error ?? 'Looking which version this is…'}</p></div>;
    const { offer, doing, error, checkedAt } = all;
    const { current, previous, passed } = releases;
    const server = own || releases.server;
    const back = previous && previous.version !== offer?.version ? previous.version : null;
    return (
      <div className="upd">
        <header>
          <h1>Updates</h1>
          <p>A new version takes over while agents go on working. Only when it needs a new application, Vibeness starts again. Chats and settings stay.</p>
        </header>
        <section className="ds-card upd-card" aria-label="This version">
          <div className="upd-row">
            <div>
              <h2>Version {current.version}</h2>
              <p role="status">
                {doing === 'checking' ? 'Checking for a new one…' : !server ? 'No update server is set, so nobody is asked for a new one.' : checkedAt === null ? 'Nobody has checked for a new one yet.' : `${offer ? 'Checked' : 'The newest there is. Checked'} ${new Date(checkedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.`}
              </p>
            </div>
            <Button loading={doing === 'checking'} disabled={!server || doing !== null} onClick={() => act('check')}>{doing !== 'checking' && <RefreshCw size={13} />} Check</Button>
          </div>
          {error && <p role="alert" className="upd-trouble">{error}</p>}
          {current.notes && <details><summary>What is new in it</summary><div className="upd-notes"><Markdown text={current.notes} /></div></details>}
        </section>
        {offer && <New offer={offer} now={all} />}
        {back && (
          <div className="upd-row">
            <div>{back in passed ? `Version ${back} was used before this one.` : `Version ${back} is still here.`}<p>What features have kept for a newer version waits until it is used again.</p></div>
            <Button variant="outline" loading={doing === 'changing'} disabled={doing !== null} onClick={() => act('use', { version: back })}>{back in passed ? `Use ${back} again` : `Go back to ${back}`}</Button>
          </div>
        )}
        <div className="upd-settings">
          <div className="upd-row">
            <div>Check by itself<small>Once a day. Only the version is asked for; nothing about you is sent.</small></div>
            <Switch aria-label="Check by itself" checked={auto === true} onCheckedChange={(value) => void v.base.call('settings.set', { feature: v.id, name: 'auto', value })} />
          </div>
          <Server value={String(own ?? '')} usual={releases.server} />
        </div>
      </div>
    );
  }

  /** Nothing, unless there is something new that the user has not turned down. */
  function Hint() {
    const all = useLive(now);
    const version = all?.offer?.version;
    if (!version || version in (all.releases?.passed ?? {})) return null;
    const name = `Version ${version} is there`;
    return <button type="button" className="upd-top" aria-label={name} title={name} onClick={() => v.app.page.set(PAGE)}><CircleArrowUp size={15} /></button>;
  }
  v.add(Top, Hint, { order: 10 });
  v.add(Page, { title: 'Updates', icon: CircleArrowUp, render: View }, { name: 'page', order: 5 });
});
