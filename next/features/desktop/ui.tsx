import { useState } from 'react';
import { Button } from '@vibeness/ui';
import { EMPTY_CHAT } from './empty.ts';
import { cell, Composer, feature, Feed, One, Root, useDerived, useLive } from '@vibeness/sdk/window';
import { Page, Panel, Sidebar } from './api.ts';
import './desktop.css';

export default feature((v) => {
  const none = cell(EMPTY_CHAT);

  function ChatView() {
    const id = useLive(v.app.chat);
    const known = useLive(v.base.chats).some((c) => c.id === id);
    const chat = useLive(id && known ? v.base.chat(id) : none);
    const feed = useLive(v.read(Feed));
    const composer = useLive(v.read(Composer));
    const shown = chat.id ? chat : null;
    return (
      <section className="desk-chat" data-empty={!shown}>
        {shown ? <One entry={feed} props={{ chat: shown }} /> : <h1>What shall we make?</h1>}
        <One entry={composer} props={{ chat: shown }} />
      </section>
    );
  }

  function Window() {
    const sidebar = useLive(v.read(Sidebar));
    const page = useLive(v.app.page);
    const pages = useLive(v.read(Page));
    const panels = [...useLive(v.read(Panel)).values()];
    // As text, so that the same numbers are the same value.
    const counts = JSON.parse(useDerived(() => JSON.stringify([...v.read(Panel).get().values()].map((p) => p.value.count?.() ?? 0)), [])) as number[];
    const chatId = useLive(v.app.chat);
    const title = useLive(v.base.chats).find((c) => c.id === chatId)?.title;
    const connected = useLive(v.base.connected);
    const safe = useLive(v.base.safe);
    const [open, setOpen] = useState<string | null>(null);
    const current = page ? pages.get(page) : undefined;
    const panel = panels.find((p) => p.key === open);
    return (
      <div className="desk">
        <aside className="desk-side">
          <One entry={sidebar} props={{}} />
        </aside>
        <main className="desk-main">
          <header>
            <span>{current?.value.title ?? title ?? 'New chat'}</span>
            {safe && <em role="status">Safe mode: your features do not run</em>}
            {!connected && <em>Connecting…</em>}
            <nav aria-label="Panels">
              {panels.map(({ key, value: { icon: Icon, title: name } }, i) => (
                <Button key={key} variant={open === key ? 'secondary' : 'ghost'} size="sm" aria-label={counts[i] ? `${name}, ${counts[i]}` : name} aria-pressed={open === key} onClick={() => setOpen(open === key ? null : key)}>
                  <Icon size={14} /> {name}
                  {counts[i]! > 0 && <span className="desk-count">{counts[i]}</span>}
                </Button>
              ))}
            </nav>
          </header>
          <div className="desk-body">
            {current ? (
              <section className="desk-page">
                <One entry={{ ...current, value: current.value.render }} props={{}} />
              </section>
            ) : (
              <ChatView />
            )}
            {panel && (
              <section className="desk-panel" aria-label={panel.value.title}>
                <One entry={{ ...panel, value: panel.value.render }} props={{}} />
              </section>
            )}
          </div>
        </main>
      </div>
    );
  }
  v.add(Root, Window);
});
