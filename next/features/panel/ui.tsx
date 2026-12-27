import { Button } from '@vibeness/ui';
import { useState } from 'react';
import { Composer, feature, Feed, One, Root, useLive } from '@vibeness/sdk/window';
import { Card } from './api.ts';
import './panel.css';

export default feature((v) => {
  function ChatView({ id }: { id: string }) {
    const chat = useLive(v.base.chat(id));
    const feed = useLive(v.read(Feed));
    const composer = useLive(v.read(Composer));
    return (
      <>
        <One entry={feed} props={{ chat }} />
        <One entry={composer} props={{ chat }} />
      </>
    );
  }
  function View() {
    const [tab, setTab] = useState<'chat' | 'tools'>('chat');
    const id = useLive(v.app.chat);
    const known = useLive(v.base.chats).some((c) => c.id === id);
    const composer = useLive(v.read(Composer));
    const cards = [...useLive(v.read(Card)).values()];
    return (
      <div className="pan">
        <header>
          <Button size="sm" variant={tab === 'chat' ? 'secondary' : 'ghost'} onClick={() => setTab('chat')}>Chat</Button>
          <Button size="sm" variant={tab === 'tools' ? 'secondary' : 'ghost'} onClick={() => setTab('tools')}>Tools {cards.length}</Button>
          <span />
          <Button size="sm" variant="ghost" onClick={() => { v.app.chat.set(null); setTab('chat'); }}>New chat</Button>
        </header>
        {tab === 'tools' ? (
          <div className="pan-deck">
            {cards.map((card) => (
              <section key={card.key} aria-label={card.value.title}>
                <h2>{card.value.title}</h2>
                <One entry={{ ...card, value: card.value.render }} props={{}} />
              </section>
            ))}
          </div>
        ) : id && known ? (
          <ChatView id={id} />
        ) : (
          <><div className="pan-space" /><One entry={composer} props={{ chat: null }} /></>
        )}
      </div>
    );
  }
  v.add(Root, View);
});
