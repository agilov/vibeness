import { Button } from '@vibeness/ui';
import { ArrowUp, MessageCircleQuestion, MessageSquarePlus, RotateCcw, Square } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AboveComposer, All, cell, Command, ComposerCommand, feature, Feed, isShortcut, NO_CHAT, One, Panel, shortcut, statusOf, useLive } from '@vibeness/sdk/window/internal';
import './aside.css';

export default feature((v) => {
  const PANEL = `${v.id}.panel`;
  /** What is being written, by chat. */
  const drafts = cell<Record<string, string>>({});
  const trouble = cell<Record<string, string>>({});
  /** The first question begins the chat for it, and the second one may be quicker. */
  const beginning = new Map<string, Promise<string>>();
  const asideOf = (chat: string) => v.base.asides.get().find((c) => c.aside === chat && !c.isGuest)?.id ?? null;

  const ask = async (chat: string, text: string) => {
    trouble.set({ ...trouble.get(), [chat]: '' });
    try {
      let id = asideOf(chat);
      if (!id) {
        const going = beginning.get(chat) ?? v.base.call<string>('chats.fork', { chat, aside: true }).finally(() => beginning.delete(chat));
        beginning.set(chat, going);
        id = await going;
      }
      await v.base.call('chats.send', { chat: id, text });
    } catch (error) {
      drafts.set({ ...drafts.get(), [chat]: [text, drafts.get()[chat]].filter(Boolean).join('\n') });
      trouble.set({ ...trouble.get(), [chat]: (error as Error).message });
    }
  };
  const drop = async (chat: string) => {
    const id = asideOf(chat);
    if (id) await v.base.call('chats.remove', { chat: id, sure: true }).catch((e: Error) => trouble.set({ ...trouble.get(), [chat]: e.message }));
  };
  const keep = async (chat: string) => {
    const id = asideOf(chat);
    if (!id) return;
    try {
      await v.base.call('chats.own', { chat: id });
      v.app.panel.set(null);
      v.app.chat.set(id);
    } catch (error) {
      trouble.set({ ...trouble.get(), [chat]: (error as Error).message });
    }
  };

  function View() {
    const id = useLive(v.app.chat);
    return id ? <Beside key={id} chat={id} /> : <p className="aside-note">Open a chat to ask something about it.</p>;
  }

  function Beside({ chat }: { chat: string }) {
    const own = useLive(v.base.asides).find((c) => c.aside === chat && !c.isGuest)?.id;
    const live = useLive(useMemo(() => (own ? v.chats.live(own) : cell(NO_CHAT)), [own]));
    const feed = useLive(v.read(Feed));
    const above = useLive(v.read(AboveComposer)).filter((e) => e.feature === feed?.feature);
    const text = useLive(drafts)[chat] ?? '';
    const error = useLive(trouble)[chat];
    const [asked, setAsked] = useState(false);
    const field = useRef<HTMLTextAreaElement>(null);
    useEffect(() => field.current?.focus(), []);
    const isThere = live.id !== '';
    // What was said before belongs to the chat beside it.
    const shown = useMemo(() => {
      const from = live.messages.findIndex((m) => m.context?.some((c) => c.feature === v.id));
      return { ...live, messages: from === -1 ? live.messages.filter((m) => live.waiting.includes(m.id)) : live.messages.slice(from).map((m) => ({ ...m, anew: false })) };
    }, [live]);
    const works = isThere && ['working', 'asks'].includes(statusOf(live));
    useEffect(() => {
      if (isThere) setAsked(false);
    }, [isThere]);
    const send = () => {
      if (!text.trim()) return;
      drafts.set({ ...drafts.get(), [chat]: '' });
      setAsked(!isThere);
      void ask(chat, text.trim()).finally(() => setAsked(false));
    };
    return (
      <div className="aside">
        {isThere && (
          <header>
            <Button size="sm" variant="ghost" title="It goes on as a chat of its own" onClick={() => void keep(chat)}><MessageSquarePlus size={13} /> Keep as a chat</Button>
            <Button size="sm" variant="ghost" title="Forgets this one" onClick={() => void drop(chat).then(() => field.current?.focus())}><RotateCcw size={13} /> New question</Button>
          </header>
        )}
        {isThere ? <One entry={feed} props={{ chat: shown }} /> : <p className="aside-note">{asked ? 'Starting the agent…' : 'The agent knows this chat and answers here. Nothing of it gets into the chat.'}</p>}
        {isThere && <div className="aside-above"><All entries={above} props={{ chat: live }} /></div>}
        {error && <p role="alert" className="aside-error">{error}</p>}
        <div className="aside-field">
          <textarea
            ref={field} rows={1} aria-label="Side question" placeholder="Ask on the side" value={text}
            onChange={(e) => drafts.set({ ...drafts.get(), [chat]: e.target.value })}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229 || e.key !== 'Enter' || e.shiftKey) return;
              e.preventDefault();
              send();
            }}
          />
          {works ? (
            <button type="button" className="code-button" aria-label="Stop the side question" title="Stop" onClick={() => void v.base.call('chats.stop', { chat: live.id })}><Square size={12} /></button>
          ) : (
            <button type="button" className="code-button" aria-label="Ask" title="Ask (Enter)" disabled={!text.trim() || asked} onClick={send}><ArrowUp size={14} /></button>
          )}
        </div>
      </div>
    );
  }

  const isOpen = () => v.app.panel.get() === PANEL;
  const toggle = () => v.app.panel.set(isOpen() ? null : PANEL);
  v.add(Panel, { title: 'Side question', icon: MessageCircleQuestion, keys: shortcut(';'), fills: true, render: View }, { name: 'panel', order: 3 });
  v.add(Command, { title: 'Ask on the side', keys: shortcut(';'), run: toggle }, { name: 'toggle' });
  v.add(ComposerCommand, {
    about: 'Asks something on the side, while the agent works. Nothing of it gets into this chat',
    hint: 'your question',
    run: async (rest, chat) => {
      if (!chat) throw new Error('There is nothing yet to ask about. Send a first message');
      v.app.panel.set(PANEL);
      if (rest) await ask(chat, rest);
    },
  }, { name: 'btw' });
  const onKey = (e: KeyboardEvent) => {
    if (!isShortcut(e, ';') || v.app.page.get() !== null) return;
    e.preventDefault();
    toggle();
  };
  window.addEventListener('keydown', onKey);
  v.onStop(() => window.removeEventListener('keydown', onKey));
});
