import { ArrowDown, ArrowLeft } from 'lucide-react';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AboveComposer, All, feature, Feed, isActive, MessageFooter, ToolLook, useLive, type Chat, type Message, type Subagent, type ToolCall } from '@vibeness/sdk/window/internal';
import { AskCard, AskFrame } from './asks.tsx';
import { Lightbox, type Picture } from './lightbox.tsx';
import { Busy, MessageView, type Looks } from './message.tsx';
import './feed.css';

/** So many messages are there at once; the others come when they are asked for. */
const STEP = 18;
const ENDS = { running: null, waiting: null, done: 'Finished.', failed: 'Failed.', stopped: 'Stopped.' };

export default feature((v) => {
  function useLooks(): Looks {
    const all = useLive(v.read(ToolLook));
    return useMemo(() => {
      const lookOf = (call: ToolCall) => all.find((l) => l.value.match(call))?.value;
      return {
        doing: (call) => lookOf(call)?.label?.(call) ?? (call.kind === 'execute' ? `Running ${call.title}` : call.title),
        bodyOf: (call) => lookOf(call)?.Body,
      };
    }, [all]);
  }

  /** Stays at the end while the user is there, and nowhere else. `sent` changes when something was written in this window. */
  function useEnd(changes: unknown, sent: unknown) {
    const viewport = useRef<HTMLDivElement>(null);
    const follows = useRef(true);
    const [away, setAway] = useState(false);
    /** Where it was when somebody looked last. What moves it here is not the user. */
    const last = useRef({ top: 0, height: 0 });
    const toEnd = useCallback(() => {
      const at = viewport.current;
      if (!at) return;
      at.scrollTop = at.scrollHeight;
      last.current = { top: at.scrollTop, height: at.scrollHeight };
    }, []);
    const go = useCallback(() => {
      follows.current = true;
      toEnd();
    }, [toEnd]);
    // Whoever has asked wants to see the answer.
    useLayoutEffect(go, [sent, go]);
    useLayoutEffect(() => {
      if (follows.current) toEnd();
    }, [changes, toEnd]);
    useEffect(() => {
      const at = viewport.current!;
      // Its own height changes with what is above the composer, and pictures and closed messages get theirs late.
      const observer = new ResizeObserver(() => follows.current && toEnd());
      observer.observe(at);
      // What comes after the messages, such as the changes below an answer, grows without any news of the chat. What the user opens
      // themselves stays under their pointer.
      let opened = -Infinity;
      const left = () => at.scrollHeight - at.clientHeight - at.scrollTop;
      const look = () => {
        follows.current = left() < 4;
        last.current = { top: at.scrollTop, height: at.scrollHeight };
      };
      const onOpen = (e: Event) => {
        if (!follows.current || !(e.target as Element).closest('summary, [aria-expanded]')) return;
        opened = performance.now();
        requestAnimationFrame(look);
      };
      const grown = () => {
        if (at.scrollHeight === last.current.height) return;
        // The end goes further away, without anybody having scrolled.
        if (!follows.current) return setAway(left() > 200);
        // What it shows may have to be fetched first.
        if (performance.now() - opened < 1_500) look();
        else toEnd();
      };
      const inside = new MutationObserver(grown);
      inside.observe(at, { childList: true, characterData: true, subtree: true });
      last.current = { top: at.scrollTop, height: at.scrollHeight };
      const onScroll = () => {
        // Every movement up is the user, however small, unless the text has become shorter.
        if (at.scrollTop < last.current.top - 0.5 && at.scrollHeight >= last.current.height) follows.current = false;
        else if (at.scrollTop > last.current.top && left() < 4) follows.current = true;
        last.current = { top: at.scrollTop, height: at.scrollHeight };
        setAway(left() > 200);
      };
      // Before the next words arrive, which would take the user back to the end.
      const onWheel = (e: WheelEvent) => {
        if (e.deltaY < 0 && at.scrollHeight > at.clientHeight) follows.current = false;
      };
      at.addEventListener('scroll', onScroll, { passive: true });
      at.addEventListener('wheel', onWheel, { passive: true });
      at.addEventListener('click', onOpen, true);
      // A picture gets its height with its last byte.
      at.addEventListener('load', grown, true);
      return () => {
        observer.disconnect();
        inside.disconnect();
        at.removeEventListener('click', onOpen, true);
        at.removeEventListener('load', grown, true);
        at.removeEventListener('scroll', onScroll);
        at.removeEventListener('wheel', onWheel);
      };
    }, [toEnd]);
    return { viewport, away, follows, toEnd: go };
  }

  function Messages({ chat, messages, going, asks, children }: { chat: Chat; messages: Message[]; going: Message | undefined; asks: boolean; children?: React.ReactNode }) {
    const footers = useLive(v.read(MessageFooter));
    const looks = useLooks();
    const { viewport, away, follows, toEnd } = useEnd(messages, useLive(v.app.sent));
    const [most, setMost] = useState(STEP);
    // What somebody is reading does not go because there is something new.
    const count = useRef(messages.length);
    if (messages.length > count.current && !follows.current) setMost(most + messages.length - count.current);
    count.current = messages.length;
    const [picture, setPicture] = useState<Picture | null>(null);
    const hidden = Math.max(0, messages.length - most);
    const before = useRef(0);
    const showEarlier = () => {
      before.current = viewport.current!.scrollHeight;
      setMost(most + STEP * 3);
    };
    // What was being read stays where it is.
    useLayoutEffect(() => {
      if (before.current > 0) viewport.current!.scrollTop += viewport.current!.scrollHeight - before.current;
      before.current = 0;
    }, [most, viewport]);
    const { id } = chat;
    const wanted = useLive(v.app.found);
    const at = wanted?.chat === id ? messages.indexOf(chat.messages[wanted.message - 1]!) : -1;
    useLayoutEffect(() => {
      if (at === -1) return;
      follows.current = false;
      // Those before it say what it is about.
      if (at < hidden + 2 && hidden > 0) return setMost(messages.length - at + 4);
      const message = viewport.current!.querySelectorAll<HTMLElement>(':scope > article')[at - hidden];
      if (!message) return;
      message.scrollIntoView({ block: message.offsetHeight > viewport.current!.clientHeight ? 'start' : 'center' });
      message.classList.add('feed-found');
      message.addEventListener('animationend', () => message.classList.remove('feed-found'), { once: true });
      v.app.found.set(null);
    }, [at, hidden, messages.length, viewport, follows]);
    const addressOf = useCallback((file: string) => v.base.file(id, file), [id]);
    const openSubagent = useCallback((agent: string) => v.app.subagent.set({ chat: id, id: agent }), [id]);
    const close = useCallback(() => setPicture(null), []);
    return (
      <>
        <div ref={viewport} className="dt-viewport" role="log" aria-label="Messages">
          {hidden > 0 && (
            <div className="vn-load-earlier-wrap">
              <button type="button" className="vn-load-earlier-btn" onClick={showEarlier}>Show earlier messages ({hidden} hidden)</button>
            </div>
          )}
          {messages.slice(hidden).map((m) => (
            <Fragment key={m.id}>
              {m.anew && <p className="feed-anew">The agent has started anew. It was told the end of what was said before.</p>}
              <MessageView message={m} waits={chat.waiting.includes(m.id)} going={m === going} asks={asks && m === going} looks={looks} addressOf={addressOf} onOpenPicture={setPicture} onOpenSubagent={openSubagent} />
              {footers.length > 0 && <All entries={footers} props={{ chat, message: m }} />}
            </Fragment>
          ))}
          {children}
        </div>
        {away && (
          <button type="button" className="vn-scroll-bottom-btn" aria-label="Scroll to bottom" onClick={toEnd}><ArrowDown size={15} /></button>
        )}
        {picture && <Lightbox picture={picture} onClose={close} />}
      </>
    );
  }

  /** The composer below stays: what is written there goes to the agent of the chat. */
  function SubagentView({ chat, agent }: { chat: Chat; agent: Subagent }) {
    const back = agent.parent;
    const from = chat.subagents.find((a) => a.id === back);
    const goBack = useCallback(() => v.app.subagent.set(back === null ? null : { chat: chat.id, id: back }), [back, chat.id]);
    useEffect(() => {
      const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && goBack();
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [goBack]);
    const last = agent.messages.at(-1);
    const asks = chat.asks.some((a) => a.of === agent.id);
    return (
      <section className="feed" aria-label={`Subagent ${agent.number}`}>
        <div className="vn-subagent-head">
          <button type="button" onClick={goBack}><ArrowLeft size={13} /><span>{from?.title ?? chat.title}</span></button>
          <strong>Subagent {agent.number}: {agent.title}</strong>
        </div>
        <Messages chat={chat} messages={agent.messages} going={isActive(agent) && last?.role === 'agent' && last.doneAt === undefined ? last : undefined} asks={asks}>
          {agent.messages.length === 0 && <p className="vn-subagent-note">It has not said anything yet.</p>}
          {isActive(agent) && last?.role !== 'agent' && <Busy text="Thinking…" asks={asks} />}
          {ENDS[agent.state] && <p className="vn-subagent-note" data-state={agent.state}>{ENDS[agent.state]} {agent.error}</p>}
        </Messages>
      </section>
    );
  }

  function View({ chat }: { chat: Chat }) {
    const open = useLive(v.app.subagent);
    const agent = open?.chat === chat.id ? chat.subagents.find((a) => a.id === open.id) : undefined;
    const works = chat.run?.working ?? false;
    // What waits behind an answer is above the composer, where it can be changed.
    const messages = useMemo(() => (works ? chat.messages.filter((m) => !chat.waiting.includes(m.id)) : chat.messages), [works, chat.messages, chat.waiting]);
    if (agent) return <SubagentView key={agent.id} chat={chat} agent={agent} />;
    // While a subagent asks, the agent itself goes on.
    const asks = chat.asks.some((a) => a.of === undefined);
    const answered = chat.messages.filter((m) => !chat.waiting.includes(m.id)).at(-1);
    const going = works && answered?.role === 'agent' ? answered : undefined;
    // Before the first word of the answer there is no message yet.
    const busy = !going && (works || chat.waiting.length > 0) ? (chat.run?.session ? 'Thinking…' : 'Starting the agent…') : null;
    return (
      <div className="feed">
        <Messages key={chat.id} chat={chat} messages={messages} going={going} asks={asks}>
          {busy && <Busy text={busy} asks={asks} />}
        </Messages>
      </div>
    );
  }

  function Asks({ chat }: { chat: Chat | null }) {
    const client = useLive(v.client);
    if (!chat || chat.asks.length === 0) return null;
    const inFrame = client.kind === 'project' && !client.answers;
    return (
      <div className="feed-asks">
        {inFrame && client.askAt && <AskFrame key={chat.id} at={client.askAt} chat={chat.id} />}
        {!inFrame && chat.asks.map((ask) => <AskCard key={ask.rpc} ask={ask} chat={chat} onAnswer={(option) => void v.base.call('chats.answer', { chat: chat.id, rpc: ask.rpc, option })} />)}
      </div>
    );
  }

  v.add(Feed, View);
  v.add(AboveComposer, Asks, { order: 10 });
});
