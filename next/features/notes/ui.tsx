import { Button, Input } from '@vibeness/ui';
import { StickyNote, X } from 'lucide-react';
import { useState } from 'react';
import { feature, useLive } from '@vibeness/sdk/window';
import { Panel } from '@features/desktop';
import { Card } from '@features/panel';

/** Shows in the desktop and on a page. Where one of the two frames is missing, nobody reads that addition. */
export default feature((v) => {
  function View() {
    const notes = useLive(v.live<string[]>('all')) ?? [];
    const [text, setText] = useState('');
    return (
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) void v.call('add', { text }).then(() => setText('')); }}>
        <Input aria-label="New note" placeholder="New note" value={text} onChange={(e) => setText(e.target.value)} />
        {notes.map((note, at) => (
          <p key={at} style={{ display: 'flex', alignItems: 'center', margin: '6px 0' }}>
            <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{note}</span>
            <Button type="button" size="icon" variant="ghost" aria-label={`Remove ${note}`} onClick={() => void v.call('remove', { at, text: note })}><X size={13} /></Button>
          </p>
        ))}
      </form>
    );
  }
  v.add(Panel, { title: 'Notes', icon: StickyNote, render: View }, { name: 'panel', order: 2 });
  v.add(Card, { title: 'Notes', render: View });
});
