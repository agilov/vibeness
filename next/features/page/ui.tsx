import { Button } from '@vibeness/ui';
import { Crosshair } from 'lucide-react';
import { useState } from 'react';
import { feature, useLive } from '@vibeness/sdk/window';
import { ComposerAction } from '@features/composer';
import { Card } from '@features/panel';

/** Talks to the script in the page (`src/devtools/inject.ts`), which has no React and no token. */
export default feature((v) => {
  const say = (message: object) => window.parent.postMessage({ vibeness: message }, location.origin);
  const onMessage = ({ origin, source, data }: MessageEvent) => {
    if (origin !== location.origin || source !== window.parent || !data?.vibeness?.picked) return;
    v.app.draft.set(`${v.app.draft.get()}${v.app.draft.get() ? ' ' : ''}\`${data.vibeness.picked}\` `);
  };
  window.addEventListener('message', onMessage);
  v.onStop(() => window.removeEventListener('message', onMessage));

  function Pick() {
    return (
      <Button size="icon" variant="ghost" aria-label="Pick an element of the page" onClick={() => say({ pick: true })}>
        <Crosshair size={14} />
      </Button>
    );
  }
  function About() {
    const [title] = useState(() => window.parent.document.title);
    const folder = useLive(v.app.folder);
    return <p style={{ margin: 0 }}>{title}<br /><small>{folder}</small></p>;
  }
  v.add(ComposerAction, Pick);
  v.add(Card, { title: 'Page', render: About });
});
