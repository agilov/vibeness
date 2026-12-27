import { Button } from '@vibeness/ui';
import { MessageSquarePlus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { All, feature, useLive, type ChatSummary, type Verdict } from '@vibeness/sdk/window';
import { Page, Sidebar } from '@features/desktop';
import { SidebarTop } from './api.ts';
import './sidebar.css';

export default feature((v) => {
  function View() {
    const chats = useLive(v.base.chats);
    const chat = useLive(v.app.chat);
    const page = useLive(v.app.page);
    const top = useLive(v.read(SidebarTop));
    const pages = [...useLive(v.read(Page)).values()];
    const [question, setQuestion] = useState<{ chat: ChatSummary; answer: Verdict } | null>(null);

    const open = (id: string | null) => {
      v.app.page.set(null);
      v.app.chat.set(id);
    };
    const remove = async (one: ChatSummary, sure = false) => {
      const answer = await v.base.call<Verdict & { removed: boolean }>('chats.remove', { chat: one.id, sure });
      setQuestion(answer.removed ? null : { chat: one, answer });
      if (answer.removed && chat === one.id) open(null);
    };

    return (
      <div className="side">
        <All entries={top} props={{}} />
        <button className="side-row" onClick={() => open(null)}>
          <MessageSquarePlus size={15} /> New chat
        </button>
        {pages.map(({ key, value: { title, icon: Icon } }) => (
          <button key={key} className="side-row" aria-current={page === key} onClick={() => v.app.page.set(key)}>
            <Icon size={15} /> {title}
          </button>
        ))}
        <h2>Chats</h2>
        {question && (
          <div role="alertdialog" className="side-question">
            <p>{question.answer.reasons.join(' ')}</p>
            {question.answer.verdict === 'ask' && (
              <Button size="sm" variant="destructive" onClick={() => void remove(question.chat, true)}>
                Remove
              </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => setQuestion(null)}>
              {question.answer.verdict === 'ask' ? 'Keep' : 'OK'}
            </Button>
          </div>
        )}
        {chats.map((c) => (
          <div key={c.id} className="side-chat" data-current={!page && chat === c.id}>
            <button className="side-row" onClick={() => open(c.id)}>
              <i data-status={c.status} title={c.error ?? c.status} />
              <span>{c.title}</span>
            </button>
            <button className="side-remove" aria-label={`Remove ${c.title}`} onClick={() => void remove(c)}>
              <Trash2 size={13} />
            </button>
          </div>
        ))}
      </div>
    );
  }
  v.add(Sidebar, View);
});
