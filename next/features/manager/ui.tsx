import { Badge, Button, Input, Switch } from '@vibeness/ui';
import { Blocks } from 'lucide-react';
import { useState } from 'react';
import { feature, useLive, type FeatureInfo } from '@vibeness/sdk/window';
import { Page } from '@features/desktop';
import './manager.css';

type Filter = 'all' | 'mine' | 'attention';
const FILTERS: Array<[Filter, string]> = [['all', 'All'], ['mine', 'Mine'], ['attention', 'Needs attention']];
const NEEDS = { new: 'New, waits for you to look at it', changed: 'The files have changed; the approved version runs', broken: 'Does not build' };

export default feature((v) => {
  const troubles = (f: FeatureInfo, failed: Record<string, string>) => f.error ?? failed[f.id] ?? null;

  function Row({ f, error }: { f: FeatureInfo; error: string | null }) {
    const [adds, setAdds] = useState<Array<{ point: string; key: string }> | null>(null);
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
          {adds && <p className="mgr-adds">{adds.length ? adds.map((a) => a.point).join(' · ') : 'Adds nothing in the core'}</p>}
        </div>
        <div className="mgr-actions">
          {f.offered && <Button size="sm" variant="primary" onClick={() => act('accept', { origin: f.origin, hash: f.offered })}>{f.needs === 'new' ? 'Approve' : 'Use the change'}</Button>}
          {f.origin === 'release' && !f.customized && <Button size="sm" variant="ghost" onClick={() => act('customize')}>Customize</Button>}
          {f.customized && <Button size="sm" variant="ghost" onClick={() => act('restore')}>Back to the original</Button>}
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
