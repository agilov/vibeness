import { MarkdownFor, type MarkdownActions, type RunState } from '@vibeness/markdown';
import { ArrowDown, ArrowLeft, Check, Copy, MoreHorizontal, Search } from 'lucide-react';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@vibeness/ui';
import { AboveComposer, All, before as goesBefore, cell, Command, copyText, draftOfMessage, feature, Feed, FileLinks, FilesGoBack, isActive, isMac, isShortcut, keepInView, MessageFooter, PlanReview, RunInChat, Shell, shortcut, statusOf, TitleAction, ToolLook, useLive, usePane, usePopover, withChip, wordsOf, type Ask, type Chat, type FilesOfAnswer, type Message, type Subagent, type ToolCall } from '@vibeness/sdk/window/internal';
import { OverPanel, OverWindow } from '@vibeness/sdk/window/preview';
import type { WhichFiles } from './actions.tsx';
import { AskCard, AskFrame } from './asks.tsx';
import { Lightbox, type Picture } from './lightbox.tsx';
import { Find } from './find.tsx';
import { Busy, MessageView, type Looks, type View as Shows } from './message.tsx';
import { Questions } from './questions.tsx';
import { planReview } from './plan.tsx';
import { Quote, quoteOf } from './quote.tsx';
import './feed.css';

/** So many messages are there at once; the others come when they are asked for. */
const STEP = 18;
const ENDS = { running: null, waiting: null, done: 'Finished.', failed: 'Failed.', stopped: 'Stopped.' };

const VIEW_KEYS = isMac ? '⌃O' : 'Ctrl+O';
const NOTHING_KNOWN = cell(0);
const NO_FILES = cell<Record<string, FilesOfAnswer>>({});
/** The same file in several answers is one. */
const pathsIn = (files: Record<string, FilesOfAnswer>, messages: Message[], which: keyof FilesOfAnswer) => [...new Set(messages.flatMap((m) => files[m.id]?.[which] ?? []))];
const VIEWS: Array<{ id: Shows; title: string }> = [
  { id: 'folded', title: 'In one line' },
  { id: 'thoughts', title: 'With thoughts' },
  { id: 'all', title: 'Everything' },
];

export default feature((v) => {
  const shows = v.kept<Shows>('view', 'folded');
  /** In which chat somebody wants to find something. `times` changes with every wish. */
  const finding = cell<{ chat: string; times: number } | null>(null);
  const find = () => {
    const chat = v.app.chat.get();
    if (chat !== null) finding.set({ chat, times: (finding.get()?.times ?? 0) + 1 });
  };
  v.onStop(v.app.panes.all.subscribe(() => !v.app.panes.all.get().some((p) => p.chat.get() === finding.get()?.chat) && finding.set(null)));

  const addTo = (chat: string | null, chip: Parameters<typeof withChip>[1]) => {
    // A question on the side has no message of this kind; that of its chat is on the screen.
    const own = v.app.draftOf(v.base.asides.get().find((c) => c.id === chat)?.aside ?? chat);
    own.set(withChip(own.get(), chip));
  };
  const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1)}…` : text);
  /** By chat and commands. Only this window knows of them. */
  const runs = cell<Record<string, RunState>>({});
  const runKey = (chat: string | null, commands: string) => `${chat} ${commands.trim()}`;
  /** The agent goes on from what came of it, unless the user wants to look at it first or has ended it. */
  const run = async (chat: string | null, commands: string) => {
    const shell = v.read(Shell).get()?.value;
    if (!shell?.hear) throw new Error('The terminal is off. Turn it on under Settings, Features');
    const key = runKey(chat, commands);
    if (runs.get()[key] && !runs.get()[key]!.ended) return;
    const { [key]: before, ...others } = runs.get();
    const settle = (state?: RunState) => {
      const { [key]: _, ...rest } = runs.get();
      runs.set(state ? { ...rest, [key]: state } : rest);
    };
    runs.set({ ...others, [key]: {} });
    let ran: Awaited<ReturnType<NonNullable<typeof shell.hear>>> = null;
    try {
      ran = await shell.hear(commands);
    } finally {
      // Its shell was closed: then it is as if it had not been run.
      if (!ran) settle(before);
    }
    if (!ran) return;
    const found = /\((-?\d+)\)/.exec(ran.ended)?.[1];
    const code = found === undefined ? null : Number(found);
    settle({ ended: { code, output: ran.output } });
    const name = `$ ${cut(commands.trim().split('\n')[0]!.replace(/^[$%] /, ''), 32)}`;
    const chip = { kind: 'note' as const, name, text: `The user has run this in the terminal:\n${commands.trim()}\n\n${code === null ? ran.ended : `Exit code: ${code}`}\nOutput:\n${ran.output || '(none)'}` };
    // 130: ended with Ctrl+C.
    if (chat === null || !ran.isClean || code === null || code === 130 || v.settings.get().ran === 'message') return addTo(chat, chip);
    const message = await v.base.call<string>('chats.send', { chat, text: '\uFFFC', chips: [chip] }).catch((e: Error) => {
      addTo(chat, chip);
      throw e;
    });
    if (v.app.chat.get() === chat) v.app.sent.set(message);
  };

  function useActions(chat: Chat): MarkdownActions {
    const files = useLive(v.read(FileLinks))?.value;
    const known = useLive(files?.known ?? NOTHING_KNOWN);
    const shell = useLive(v.read(Shell))?.value;
    const isOwner = useLive(v.client).kind === 'owner';
    const { id, folder } = chat;
    const ran = useLive(runs);
    const now = useRef(chat);
    now.current = chat;
    return useMemo(() => ({
      ...(shell?.hear && isOwner && { onRun: (commands: string) => void run(id, commands).catch((e: Error) => trouble.set({ chat: now.current.aside ?? id, text: e.message })), ranOf: (commands: string) => ran[runKey(id, commands)] }),
      ...(files && isOwner && {
        fileOf: (text: string) => files.fileOf(now.current, text),
        onFile: (file) => files.open(now.current, file),
        onFileMenu: (file, { clientX: x, clientY: y }) => files.menu(now.current, file, { x, y }),
      }),
    }), [files, known, shell, isOwner, id, folder, ran]);
  }

  /** What did not go well with something that was begun in the feed. */
  const trouble = cell<{ chat: string; text: string } | null>(null);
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

  function Messages({ chat, messages, going, asks, isMain, children }: { chat: Chat; messages: Message[]; going: Message | undefined; asks: boolean; /** Not one of a subagent. */ isMain?: boolean; children?: React.ReactNode }) {
    const view = useLive(shows);
    const asksFor = useLive(finding);
    const client = useLive(v.client);
    const actions = useActions(chat);
    const footers = useLive(v.read(MessageFooter));
    const looks = useLooks();
    const { id } = chat;
    const wish = asksFor?.chat === id ? asksFor.times : 0;
    // What was sent in the chat beside this one moves nothing here.
    const sent = useLive(v.app.sent);
    const own = useRef(sent);
    if (chat.messages.some((m) => m.id === sent)) own.current = sent;
    const { viewport, away, follows, toEnd } = useEnd(messages, own.current);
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
    /** Draws it if it is further up than what is drawn, and goes there. */
    const [target, setTarget] = useState<{ id: string } | null>(null);
    const need = useCallback((message: Message) => {
      follows.current = false;
      setMost((now) => Math.max(now, messages.length - messages.indexOf(message) + 4));
    }, [messages, follows]);
    const goTo = useCallback((message: Message) => {
      need(message);
      setTarget({ id: message.id });
    }, [need]);
    useLayoutEffect(() => {
      if (target) viewport.current!.querySelector(`article[data-message="${CSS.escape(target.id)}"]`)?.scrollIntoView({ block: 'start' });
    }, [target, viewport]);

    const mayChange = isMain === true && chat.aside === null && (client.kind === 'owner' || chat.from !== null);
    const works = ['working', 'asks'].includes(statusOf(chat));
    const now = useRef(chat);
    now.current = chat;
    const fork = useCallback(async (message: Message) => v.app.chat.set(await v.base.call<string>('chats.fork', { chat: id, message: message.id })), [id]);
    /** What was written then comes back into the field, before what is there now. */
    const goBack = useLive(v.read(FilesGoBack))?.value;
    const files = useLive(goBack?.of(id) ?? NO_FILES);
    const filesNow = useRef(files);
    filesNow.current = files;
    const filesAfter = useCallback((message: Message) => {
      const after = now.current.messages.slice(now.current.messages.indexOf(message));
      const own = pathsIn(filesNow.current, after, 'own');
      return { own, others: pathsIn(filesNow.current, after, 'others').filter((f) => !own.includes(f)) };
    }, []);
    const edit = useCallback(async (message: Message, which?: WhichFiles) => {
      const draft = await draftOfMessage(now.current, message, v.base.file);
      // Files first: they may say no, and then nothing has happened.
      if (which) await goBack!.back(id, message.id, which === 'all');
      await v.base.call('chats.back', { chat: id, message: message.id }).catch(async (error: Error) => {
        if (which) await goBack!.forth(id);
        throw error;
      });
      const own = v.app.draftOf(id);
      own.set(goesBefore(draft, own.get()));
    }, [id, goBack]);
    const addressOf = useCallback((file: string) => v.base.file(id, file), [id]);
    const openSubagent = useCallback((agent: string) => v.app.subagent.set({ chat: id, id: agent }), [id]);
    const close = useCallback(() => setPicture(null), []);
    return (
      <MarkdownFor actions={actions}>
        {wish > 0 && isMain && chat.aside === null && <Find messages={messages} viewport={viewport} onShow={need} drawn={`${hidden} ${messages.length}`} wish={wish} onClose={() => finding.set(null)} />}
        {chat.aside === null && <Questions messages={messages} viewport={viewport} onShow={goTo} />}
        <div ref={viewport} className="dt-viewport" role="log" aria-label="Messages" data-quote>
          {hidden > 0 && (
            <div className="vn-load-earlier-wrap">
              <button type="button" className="vn-load-earlier-btn" onClick={showEarlier}>Show earlier messages ({hidden} hidden)</button>
            </div>
          )}
          {messages.slice(hidden).map((m) => (
            <Fragment key={m.id}>
              {m.anew && <p className="feed-anew">The agent has started anew. It was told the end of what was said before.</p>}
              <MessageView message={m} view={view} onFork={mayChange && m.doneAt !== undefined ? fork : null} onEdit={mayChange && !works ? edit : null} filesAfter={filesAfter} waits={chat.waiting.includes(m.id)} going={m === going} asks={asks && m === going} looks={looks} addressOf={addressOf} onOpenPicture={setPicture} onOpenSubagent={openSubagent} />
              {footers.length > 0 && <All entries={footers} props={{ chat, message: m }} />}
            </Fragment>
          ))}
          {children}
        </div>
        {away && (
          <button type="button" className="vn-scroll-bottom-btn" aria-label="Scroll to bottom" onClick={toEnd}><ArrowDown size={15} /></button>
        )}
        {picture && <Lightbox picture={picture} onClose={close} />}
      </MarkdownFor>
    );
  }

  /** The composer below stays: what is written there goes to the agent of the chat. */
  function SubagentView({ chat, agent }: { chat: Chat; agent: Subagent }) {
    const { isFocused } = usePane(v);
    const back = agent.parent;
    const from = chat.subagents.find((a) => a.id === back);
    const goBack = useCallback(() => v.app.subagent.set(back === null ? null : { chat: chat.id, id: back }), [back, chat.id]);
    useEffect(() => {
      const onKey = (e: KeyboardEvent) => {
        if (e.key !== 'Escape' || e.defaultPrevented || !isFocused.get()) return;
        e.preventDefault();
        goBack();
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [goBack, isFocused]);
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
        <Messages key={chat.id} isMain chat={chat} messages={messages} going={going} asks={asks}>
          {busy && <Busy text={busy} asks={asks} />}
        </Messages>
      </div>
    );
  }

  const Plan = planReview(v);
  const answer = (chat: string, rpc: Ask['rpc'], option: string | null) => v.base.call('chats.answer', { chat, rpc, option });
  /** The message waits until the agent has heard the no, and it goes on from there. */
  const comment = async (chat: string, { rpc, options }: Ask, text: string) => {
    v.app.sent.set(await v.base.call<string>('chats.send', { chat, text }));
    await answer(chat, rpc, options.find((o) => o.kind?.startsWith('reject'))?.id ?? null);
  };

  function Asks({ chat }: { chat: Chat | null }) {
    const client = useLive(v.client);
    if (!chat || chat.asks.length === 0) return null;
    const inFrame = client.kind === 'project' && !client.answers;
    return (
      <div className="feed-asks">
        {inFrame && client.askAt && <AskFrame key={chat.id} at={client.askAt} chat={chat.id} />}
        {!inFrame && chat.asks.map((ask) => <AskCard key={ask.rpc} ask={ask} chat={chat} Plan={Plan} onAnswer={(option) => answer(chat.id, ask.rpc, option)} onComments={(text) => comment(chat.id, ask, text)} />)}
      </div>
    );
  }

  /** The chat has gone back to an earlier message, and nothing was said since. */
  function WentBack({ chat }: { chat: Chat | null }) {
    const [error, setError] = useState<string | null>(null);
    const goBack = useLive(v.read(FilesGoBack))?.value;
    const files = useLive(chat?.before ? (goBack?.of(chat.id) ?? NO_FILES) : NO_FILES);
    if (!chat?.before) return null;
    const { id } = chat;
    const gone = chat.before.messages.slice(chat.messages.length);
    const back = pathsIn(files, gone, 'back');
    const stay = [...new Set([...pathsIn(files, gone, 'own'), ...pathsIn(files, gone, 'others')])];
    const goes = chat.before.messages.length - chat.messages.length;
    // The messages come in any case. What stands in the way of the files is said, and each answer has its Redo.
    const undo = () => void v.base.call('chats.forth', { chat: id }).then(() => {
      setError(null);
      if (back.length > 0) goBack!.forth(id).catch((e: Error) => trouble.set({ chat: id, text: `The messages are back, the files are not. ${e.message}` }));
    }, (e: Error) => setError(e.message));
    const says = `${goes === 1 ? '1 message' : `${goes} messages`}${back.length > 0 ? ` and ${back.length === 1 ? '1 file' : `${back.length} files`}` : ''} taken back.${stay.length > 0 ? ` ${stay.length === 1 ? '1 changed file stays' : `${stay.length} changed files stay`}.` : ''}`;
    return (
      <div className="feed-back" role="status">
        <span title={[...back.map((f) => `${f}: taken back`), ...stay.map((f) => `${f}: stays`)].join('\n') || undefined}>{error ?? says}</span>
        <Button size="sm" variant="ghost" onClick={undo}>Undo</Button>
      </div>
    );
  }
  function Trouble({ chat }: { chat: Chat | null }) {
    const now = useLive(trouble);
    return now && now.chat === chat?.id ? <p role="alert" className="feed-trouble">{now.text}</p> : null;
  }

  const transcriptOf = ({ messages }: Chat) => messages.map((m) => `**${m.role === 'user' ? 'User' : 'Agent'}:**\n\n${wordsOf(m).trim()}`).join('\n\n');
  /** What can be done with the chat as a whole. */
  function ChatMenu({ chat }: { chat: Chat }) {
    const { ref, isOpen, setOpen, close } = usePopover();
    const view = useLive(shows);
    const pick = (what: () => unknown) => () => {
      close();
      what();
    };
    return (
      <div className="vx-menu feed-menu" ref={ref}>
        <button type="button" className="code-button" aria-label="This chat" title="This chat" aria-haspopup="menu" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}><MoreHorizontal size={15} /></button>
        {isOpen && (
          <div ref={keepInView} className="vx-menu-list" role="menu" aria-label="This chat">
            <button type="button" role="menuitem" className="vx-menu-item" onClick={pick(() => setTimeout(find))}><Search size={13} className="vx-menu-icon" /><span className="vx-menu-title">Find in this chat</span><span className="vx-menu-hint">{shortcut('f')}</span></button>
            <button type="button" role="menuitem" className="vx-menu-item" onClick={pick(() => void copyText(transcriptOf(chat)).catch((e: Error) => trouble.set({ chat: chat.id, text: e.message })))}><Copy size={13} className="vx-menu-icon" /><span className="vx-menu-title">Copy the whole chat</span></button>
            <div className="feed-menu-title">Show the work <span className="vx-menu-hint">{VIEW_KEYS}</span></div>
            {VIEWS.map(({ id, title }) => <button key={id} type="button" role="menuitemradio" aria-checked={view === id} className="vx-menu-item" onClick={pick(() => shows.set(id))}><span className="vx-menu-title">{title}</span>{view === id && <Check size={13} className="vx-menu-check" />}</button>)}
          </div>
        )}
      </div>
    );
  }

  const nextView = () => shows.set(VIEWS[(VIEWS.findIndex((s) => s.id === shows.get()) + 1) % VIEWS.length]!.id);
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || v.app.page.get() !== null || v.app.chat.get() === null) return;
    // Everywhere with Ctrl: on a Mac, ⌘O opens files.
    const isView = e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && e.code === 'KeyO' && !(e.target as Element).closest?.('.term');
    if (!isView && !isShortcut(e, 'f')) return;
    e.preventDefault();
    if (isView) nextView();
    else find();
  };
  window.addEventListener('keydown', onKey);
  v.onStop(() => window.removeEventListener('keydown', onKey));

  const QuoteHere = () => <Quote onQuote={(text) => addTo(v.app.chat.get(), quoteOf(text))} />;
  v.add(Command, { title: 'Find in this chat', keys: shortcut('f'), run: find }, { name: 'find' });
  v.add(Command, { title: 'Show more or less of the work', keys: VIEW_KEYS, run: nextView }, { name: 'view' });
  v.add(RunInChat, run);
  v.add(PlanReview, Plan);
  v.add(TitleAction, ChatMenu);
  v.add(OverWindow, QuoteHere);
  v.add(OverPanel, QuoteHere);
  v.add(AboveComposer, Trouble, { order: 11 });
  v.add(AboveComposer, WentBack, { order: 12 });
  v.add(Feed, View);
  v.add(AboveComposer, Asks, { order: 10 });
});
