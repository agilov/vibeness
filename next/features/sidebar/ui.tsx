import { Button } from '@vibeness/ui';
import { All, cell, ChatAction, feature, useLive, type Verdict } from '@vibeness/sdk/window';
import { Sidebar } from '@features/desktop';
import { ChatMark, SidebarTop } from './api.ts';
import { orderOf } from './order.ts';
import { Threads } from './threads.tsx';
import './sidebar.css';

export default feature((v) => {
  /** What the user has to answer or to know. `chat`: the one to remove. */
  const question = cell<{ chat?: string; answer: Pick<Verdict, 'verdict' | 'reasons'> } | null>(null);
  const failed = (error: Error) => question.set({ answer: { verdict: 'deny', reasons: [error.message] } });
  const order = orderOf(v, (error) => failed(new Error(`The order was not kept: ${error.message}`)));

  const open = (chat: string | null, subagent?: string) => {
    v.app.page.set(null);
    v.app.chat.set(chat);
    v.app.subagent.set(chat && subagent ? { chat, id: subagent } : null);
  };
  const rename = (chat: string, title: string) => void v.base.call('chats.rename', { chat, title }).catch(failed);
  /** Removed a moment ago. One click does it, so one click has to undo it. */
  const gone = cell<{ chat: string; title: string } | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  v.onStop(() => clearTimeout(timer));
  const undo = () => {
    const { chat } = gone.get()!;
    gone.set(null);
    void v.base.call('chats.restore', { chat }).then(() => open(chat), failed);
  };

  const remove = async (chat: string, sure = false) => {
    const title = v.base.chats.get().find((c) => c.id === chat)?.title;
    try {
      const answer = await v.base.call<Verdict & { removed: boolean }>('chats.remove', { chat, sure });
      question.set(answer.removed ? null : { chat, answer });
      if (!answer.removed) return;
      if (v.app.chat.get() === chat) v.app.chat.set(null);
      gone.set({ chat, title: title ?? 'The chat' });
      clearTimeout(timer);
      timer = setTimeout(() => gone.set(null), 12_000);
    } catch (error) {
      failed(error as Error);
    }
  };

  function Question() {
    const now = useLive(question);
    const chats = useLive(v.base.chats);
    // It may have been removed in another window.
    if (!now || (now.chat && !chats.some((c) => c.id === now.chat))) return null;
    const { chat, answer } = now;
    const mayGo = answer.verdict === 'ask' && chat;
    return (
      <div role="alertdialog" className="side-question">
        <p>{answer.reasons.join(' ')}</p>
        {mayGo && <Button size="sm" variant="destructive" onClick={() => void remove(chat, true)}>Remove</Button>}
        <Button size="sm" variant="ghost" onClick={() => question.set(null)}>{mayGo ? 'Keep' : 'OK'}</Button>
      </div>
    );
  }

  function Gone() {
    const now = useLive(gone);
    return now && (
      <div role="status" className="side-gone"><span>Removed “{now.title}”</span><Button size="sm" variant="ghost" onClick={undo}>Undo</Button></div>
    );
  }

  function View() {
    const page = useLive(v.app.page);
    const chat = useLive(v.app.chat);
    const subagent = useLive(v.app.subagent);
    const top = useLive(v.read(SidebarTop));
    const marks = useLive(v.read(ChatMark));
    const actions = [...useLive(v.read(ChatAction)).values()];
    const layout = useLive(order.layout);
    const chats = useLive(v.base.chats);
    const agents = useLive(v.base.agents);
    const profile = useLive(v.app.profile);
    return (
      <div className="side">
        <All entries={top} props={{}} />
        <Question />
        <Gone />
        {layout && (
          <Threads
            key={profile}
            chats={chats}
            agents={agents}
            marks={marks}
            layout={layout}
            change={order.change}
            chat={page ? null : chat}
            subagent={!page && subagent?.chat === chat ? (subagent?.id ?? null) : null}
            onOpen={open}
            onRename={rename}
            onRemove={(id) => void remove(id)}
            more={(id) => { const one = chats.find((c) => c.id === id); return one ? actions.filter(({ value }) => value.isFor(one)).map(({ key, value }) => ({ ...value, key })) : []; }}
          />
        )}
      </div>
    );
  }
  v.add(Sidebar, View);
});
