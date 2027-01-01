import { Button } from '@vibeness/ui';
import { ArrowRightLeft, CircleAlert, ShieldCheck } from 'lucide-react';
import { AboveComposer, cell, ChatAction, ComposerMenu, feature, hostOf, useLive, usePane, type Chat, type ChatSummary } from '@vibeness/sdk/window/internal';
import { Pasted } from '@vibeness/sdk/window/preview';
import './moves.css';

const LINK = /^\s*vibeness:\/\/move\/[\w-]{22}\s*$/;

/** The base hands chats over (`base/moves.ts`). Here the user asks for it, on both sides. */
export default feature((v) => {
  /** `chat`: the one it is about; null for whichever is on screen. */
  const said = cell<{ chat: string | null; text: string; isError?: true } | null>(null);
  const failed = (chat: string | null) => (error: Error) => said.set({ chat, text: error.message, isError: true });
  const isPanel = () => v.client.get().kind === 'project';
  const there = () => (isPanel() ? 'Vibeness' : 'Web DevTools');

  const offer = async (chat: string) => {
    v.app.page.set(null);
    v.app.chat.set(chat);
    said.set(null);
    try {
      const link = await v.base.call<string>('chats.offer', { chat });
      // A window without the keyboard may not write there.
      await navigator.clipboard.writeText(link).catch(() => said.set({ chat, text: `Paste this into ${there()}: ${link}` }));
    } catch (error) {
      failed(chat)(error as Error);
    }
  };
  // It is about what was just done. Whoever goes on has read it.
  v.onStop(v.app.sent.subscribe(() => said.set(null)));
  v.onStop(v.app.chat.subscribe(() => {
    const about = said.get()?.chat;
    if (!about || about !== v.app.chat.get()) said.set(null);
  }));
  const receive = async (link: string) => {
    said.set(null);
    try {
      const chat = await v.base.call<string>('chats.receive', { link: link.trim() });
      v.app.chat.set(chat);
    } catch (error) {
      failed(null)(error as Error);
    }
  };

  const isHere = (chat: ChatSummary) => hostOf(chat.id) === null && !(isPanel() && !chat.from && !(v.client.get() as { answers?: boolean }).answers);
  v.add(ChatAction, { title: `Move to ${there()}`, about: `Copies a link. Paste it into the message field of ${there()}, and the chat goes there`, icon: ArrowRightLeft, isFor: isHere, run: (chat) => void offer(chat) }, { name: 'move' });
  // On a page, where the list of chats is one click further away.
  let inMenu: (() => void) | null = null;
  const fillMenu = () => {
    const chat = v.chats.list.get().find((c) => c.id === v.app.chat.get());
    const isWanted = isPanel() && chat !== undefined && isHere(chat);
    if (isWanted === (inMenu !== null)) return;
    inMenu?.();
    inMenu = isWanted ? v.add(ComposerMenu, { title: 'Move to Vibeness', icon: ArrowRightLeft, run: () => void offer(v.app.chat.get()!) }, { name: 'move', order: 20 }) : null;
  };
  fillMenu();
  for (const source of [v.chats.list, v.app.chat, v.client]) v.onStop(source.subscribe(fillMenu));
  v.add(Pasted, (text) => {
    if (!LINK.test(text)) return false;
    void receive(text);
    return true;
  });

  // One that was offered and is gone has arrived.
  let offered: string[] = [];
  const known = new Map<string, { title: string; profile: string }>();
  const follow = () => {
    const now = v.base.offered.get();
    const chats = v.chats.list.get();
    if (!v.connected.get()) return;
    for (const id of offered) if (!now.includes(id) && !chats.some((c) => c.id === id) && known.get(id)?.profile === v.app.profile.get()) said.set({ chat: null, text: `“${known.get(id)!.title}” is in ${there()} now` });
    for (const { id, title, profile } of chats) if (now.includes(id)) known.set(id, { title, profile });
    // Either of the two may arrive first. One of another profile is only out of sight.
    offered = [...new Set([...offered.filter((id) => now.includes(id)), ...now.filter((id) => chats.some((c) => c.id === id))])];
  };
  follow();
  v.onStop(v.base.offered.subscribe(follow));
  v.onStop(v.chats.list.subscribe(follow));

  function Note({ chat }: { chat: Chat | null }) {
    const isOffered = useLive(v.base.offered).includes(chat?.id ?? '');
    const now = useLive(said);
    const isOwner = useLive(v.client).kind === 'owner';
    const isFocused = useLive(usePane(v).isFocused);
    const news = now && ((now.chat === null && isFocused) || now.chat === chat?.id) ? now : null;
    return (
      <>
        {news && (
          <div className="move" role={news.isError ? 'alert' : 'status'}>
            {news.isError ? <CircleAlert size={14} /> : <ArrowRightLeft size={14} />}<span>{news.text}</span>
            <Button size="sm" variant="ghost" onClick={() => said.set(null)}>OK</Button>
          </div>
        )}
        {chat && isOffered && (
          <div className="move" role="status">
            <ArrowRightLeft size={14} /><span>{news ? 'This chat waits to be moved.' : `The link is copied. Paste it into the message field of ${there()}, and this chat goes there.`}</span>
            <Button size="sm" variant="ghost" onClick={() => void offer(chat.id)}>Copy again</Button>
            <Button size="sm" variant="outline" onClick={() => void v.base.call('chats.keep', { chat: chat.id }).then(() => said.set(null), failed(chat.id))}>Keep it here</Button>
          </div>
        )}
        {chat?.from && isOwner && !isOffered && hostOf(chat.id) === null && (
          <div className="move">
            <ShieldCheck size={14} /><span>This chat was held on a page, where scripts could write in it. So its agent asks before everything it does.</span>
            <Button size="sm" variant="outline" onClick={() => void v.base.call('chats.trust', { chat: chat.id }).catch(failed(chat.id))}>Trust it</Button>
          </div>
        )}
      </>
    );
  }
  v.add(AboveComposer, Note, { order: 5 });
});
