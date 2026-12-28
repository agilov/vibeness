import { Button } from '@vibeness/ui';
import { Crosshair } from 'lucide-react';
import { useState } from 'react';
import { CHIP, feature, useLive } from '@vibeness/sdk/window';
import { ComposerAction, ComposerMenu } from '@features/composer';
import { Card } from '@features/panel';

/** Talks to the script in the page (`src/devtools/inject.ts`), which has no React and no token. */
export default feature((v) => {
  const say = (message: object) => window.parent.postMessage({ vibeness: message }, location.origin);
  const onMessage = ({ origin, source, data }: MessageEvent) => {
    if (origin !== location.origin || source !== window.parent || !data?.vibeness?.picked) return;
    const { selector, html } = data.vibeness.picked;
    const { text, chips } = v.app.draft.get();
    const name = selector.split(' > ').at(-1);
    v.app.draft.set({ text: `${text}${text && !/\s$/.test(text) ? ' ' : ''}${CHIP} `, chips: [...chips, { kind: 'note', name, text: `Selector: ${selector}\n${html}` }] });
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
  v.add(ComposerMenu, { title: 'Pick an element', icon: Crosshair, key: 'e', run: () => say({ pick: true }) }, { name: 'pick' });
  v.add(Card, { title: 'Page', render: About });
});
