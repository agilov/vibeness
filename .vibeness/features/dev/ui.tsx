import { Badge, Button } from '@vibeness/ui';
import { Card, feature, log, useLive } from '@vibeness/sdk/window';
import { useState } from 'react';

const SAYS = { current: ['success', 'Runs your code'], waiting: ['warning', 'New code is on its way'], broken: ['danger', 'New code is broken'] } as const;

export default feature((v) => {
  const now = v.live<{ code: keyof typeof SAYS; version: string; trouble: string | null; sandbox: string | null } | null>('now');
  // The window of the application has no key for it. In a browser it is the usual one, and does the same.
  const page = window.parent;
  const onKey = (e: KeyboardEvent) => {
    if (e.code !== 'KeyR' || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
    e.preventDefault();
    page.location.reload();
  };
  for (const at of [page, window]) {
    at.addEventListener('keydown', onKey);
    v.onStop(() => at.removeEventListener('keydown', onKey));
  }

  function Dev() {
    const state = useLive(now);
    const [error, setError] = useState<string | null>(null);
    if (!state) return <p>This page is not from <code>bun run dev</code> of Vibeness.</p>;
    const [variant, text] = SAYS[state.code];
    const run = (action: string, args?: object) => {
      setError(null);
      log(v, action, args);
      return v.call<string>(action, args).catch((e: Error) => void setError(e.message));
    };
    const open = (anew: boolean) => void run('sandbox', { anew }).then((url) => url && window.open(url, '_blank'));
    return (
      <div style={{ display: 'grid', gap: 8, justifyItems: 'start' }}>
        <span><Badge variant={variant}>{text}</Badge> {state.version}</span>
        {state.trouble && <pre style={{ maxHeight: 160, width: '100%', margin: 0, overflow: 'auto', whiteSpace: 'pre-wrap', fontSize: 'var(--font-size-xs)', lineHeight: 'var(--leading-xs)' }}>{state.trouble}</pre>}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          <Button size="sm" title="With a pretended agent and chats of its own. It opens in the browser" onClick={() => open(false)}>Open a sandbox</Button>
          {state.sandbox && <Button size="sm" variant="ghost" onClick={() => open(true)}>Start it over</Button>}
          <Button size="sm" variant="ghost" title="Agents and shells go on" onClick={() => void run('restart')}>Restart the core</Button>
          <Button size="sm" variant="ghost" title="They keep the code they have begun with, so that a mistake does not take this chat away. A change in src/base or src/devtools needs a new start of `bun run dev`" onClick={() => void run('renew')}>Take the new Web DevTools</Button>
        </div>
        {error && <p role="alert">{error}</p>}
      </div>
    );
  }
  v.add(Card, { title: 'Development', about: 'Vibeness that runs here', render: Dev }, { name: 'card' });
});
