import { Button } from '@vibeness/ui';
import { ArrowUp, Paperclip, Pencil, Plus, SlashSquare, Square, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { AboveComposer, AgentContext, AgentUsage, All, before, beginningOf, cell, CHIP, Composer, ComposerAction, ComposerCommand, ComposerFooter, ComposerMenu, ComposerPlace, draftOfMessage, feature, hostOf, isMac, isShortcut, keepInView, MentionSource, OF, RunInChat, SendMessage, Shell, shortcut, statusOf, useLive, usePane, usePopover, wordsOf, type AgentCommand, type Chat, type Draft, type Message, type NewChip } from '@vibeness/sdk/window/internal';
import { BeforeSend, Pasted } from '@vibeness/sdk/window/preview';
import { Guess } from './context.tsx';
import { Editor, type Word } from './editor.ts';
import { readFiles } from './files.ts';
import { Branch, FolderPicker, usePlace, type Listing, type Place } from './folder.tsx';
import { matching, Suggest, type Suggestion } from './suggest.tsx';
import './composer.css';

const NOTHING: Draft = { text: '', chips: [] };
const isEmpty = ({ text, chips }: Draft) => chips.length === 0 && text.trim() === '';

/** What is to be run and not said: behind an exclamation mark at the very beginning. */
const commandsIn = (text: string): string | null => /^!(?!!)\s*(\S[\s\S]*)$/.exec(text)?.[1]?.trim() ?? null;

export default feature((v) => {
  /** The agent that was chosen may be gone by now. */
  const settings = () => {
    const { agent, wants } = v.app.start.get();
    if (agent !== undefined && !v.agents.get().some((a) => a.id === agent)) return {};
    const of = (agent ?? v.agents.get()[0]?.id ?? '').split('.')[0]!;
    const login = v.app.here.get() === null ? v.base.logins.get()?.uses[v.app.profile.get()]?.[of]?.all.find((id) => id === v.app.login.get()) : undefined;
    // Nothing chosen: the profile says what new chats begin with.
    return { agent, ...(login && { loginId: login }), ...(Object.keys(wants).length > 0 && { wants }) };
  };

  /** Where the agent of the next new chat works besides its folder. */
  const alsoIn = cell<string[]>([]);
  /** What did not go well, and in which chat. */
  const problem = cell<{ chat: string | null; text: string } | null>(null);
  /** It goes back where it came from, before what was typed in the meantime. */
  const putBack = (chat: string | null, { text, chips }: Draft) => {
    const own = v.app.draftOf(chat);
    own.set(before({ text, chips }, own.get()));
  };

  /** The chat that is being made for the first message. The second one may be quicker than it. */
  let beginning: Promise<string> | null = null;
  const begin = async ({ text, chips }: Draft): Promise<string> => {
    const profile = v.app.profile.get();
    if (!v.app.folder.get() && v.app.here.get() !== null) throw new Error('Nothing is known of this host yet. Wait until it is connected');
    const title = wordsOf({ parts: [{ type: 'text', text }], chips: chips.map((c) => (c.kind === 'file' ? { ...c, id: '' } : c)) });
    const own = v.app.draftOf(null);
    const id = await v.base.call<string>('chats.create', { folder: v.app.folder.get(), title: beginningOf(title), ...(alsoIn.get().length > 0 && { folders: alsoIn.get() }), ...settings() });
    alsoIn.set([]);
    v.app.login.set(null);
    if (v.app.profile.get() === profile && v.app.panes.all.get().some((p) => p.chat.get() === null)) {
      // What was typed in the meantime is for the chat that has just begun. In this order, the field keeps it and its cursor.
      v.app.draftOf(id).set(own.get());
      v.app.panes.begun(id);
      own.set(NOTHING);
    }
    return id;
  };

  /** One after the other, or the second message could overtake the first. */
  let turn: Promise<unknown> = Promise.resolve();
  const send = (draft: Draft, chat: Chat | null, now: boolean): Promise<void> => {
    if (!chat) beginning ??= begin(draft).finally(() => (beginning = null));
    const target = chat ? Promise.resolve(chat.id) : beginning!;
    let known: string | null = chat?.id ?? null;
    problem.set(null);
    // The answer comes in the chat, not in that of a subagent.
    v.app.subagent.set(null);
    const work = turn.then(async () => {
      known = await target;
      const message = await v.base.call<string>('chats.send', { chat: known, text: draft.text.trim(), chips: draft.chips });
      v.app.sent.set(message);
      if (now) await v.base.call('chats.now', { chat: known, message });
    });
    // Without a listener of its own, a failure would count as nobody's.
    target.catch(() => {});
    turn = work.catch((e: Error) => {
      putBack(known, draft);
      problem.set({ chat: known, text: e.message });
    });
    return turn as Promise<void>;
  };

  // The answers may come from another computer, and only texts can be shown.
  const texts = (value: unknown) => (Array.isArray(value) ? value.filter((t): t is string => typeof t === 'string').slice(0, 500) : []);
  const placeOf = (folder: string, here: string | null): Promise<Place> =>
    v.call('branch', { folder }, here).then((said) => ({ branch: typeof said === 'string' ? said : null, gone: (said as { gone?: unknown } | null)?.gone === true }));
  /** The folder may be deleted beside its chat, and nothing in the chat says so. */
  function useGoes(folder: string | null): number {
    const [times, setTimes] = useState(0);
    useEffect(() => {
      if (folder === null) return;
      let was: unknown;
      const timer = setInterval(() => {
        if (document.hidden) return;
        void v.call('there', { folder }, null).then((is) => is !== was && ((was = is), setTimes((n) => n + 1)), () => {});
      }, 2_000);
      return () => clearInterval(timer);
    }, [folder]);
    return times;
  }
  /** A browser may show the page of a computer that is somewhere else, and there nobody would see its dialog. */
  const isApplication = '__TAURI_INTERNALS__' in globalThis;
  const pickFolder = (at: string) => v.base.call<string | null>('folders.pick', { at });
  const listFolders = async (at: string, here: string | null): Promise<Listing> => {
    const { folder, parent, folders } = await v.call<Listing>('folders', { at }, here);
    return { folder: String(folder), parent: parent && String(parent), folders: texts(folders) };
  };

  type OwnCommand = AgentCommand & { run?(rest: string, chat: string | null): void | Promise<void> };
  /** Those of features, by names that nobody else has. */
  const ownCommands = (theirs: AgentCommand[]): OwnCommand[] => {
    const taken = new Set(theirs.map((c) => c.name));
    return [...v.read(ComposerCommand).get().values()].map(({ key, feature: owner, value }) => {
      const short = key.slice(key.indexOf('.') + 1);
      const name = taken.has(short) ? `${owner}:${short}` : short;
      taken.add(name);
      return { name, about: value.about, hint: value.hint, run: value.run };
    });
  };

  const RENAME: OwnCommand = {
    name: 'rename', about: 'Give this chat another name', hint: 'the new name',
    run: async (rest, chat) => {
      const title = rest.replace(/\s+/g, ' ').trim();
      if (!title) throw new Error('Write the new name behind it: /rename Fix the cart');
      await v.base.call('chats.rename', { chat, title });
    },
  };

  function useCommands(chat: Chat | null): OwnCommand[] {
    const pane = usePane(v);
    const agents = useLive(pane.agents);
    const { agent } = useLive(v.app.start);
    // They are of this computer, and a host has none.
    const here = useLive(pane.here);
    useLive(v.read(ComposerCommand));
    const theirs = chat && chat.commands.length > 0 ? chat.commands : ((agents.find((a) => a.id === (chat ? chat.agent : agent)) ?? agents[0])?.commands ?? []);
    // The same for every agent and at once. Some have one of their own, which would only be heard of after an answer.
    const others = chat ? theirs.filter((c) => c.name !== 'rename') : theirs;
    return [...(chat ? [RENAME] : []), ...others, ...(here === null ? ownCommands([...others, RENAME]) : [])];
  }

  function useFiles(folder: string, others: string[], here: string | null, query: string | null): string[] {
    const [found, setFound] = useState<string[]>([]);
    useEffect(() => {
      if (query === null) return;
      let late = false;
      const timer = setTimeout(() => void v.call('files', { folder, others, query }, here).then((files) => late || setFound(texts(files)), () => late || setFound([])), 60);
      return () => {
        late = true;
        clearTimeout(timer);
      };
    }, [folder, others.join('\n'), here, query]);
    return query === null ? [] : found;
  }

  /** What was sent, as it was written. */
  const draftOf = (chat: Chat, message: Message): Promise<Draft> => draftOfMessage(chat, message, v.base.file);

  /** After an answer that has failed: what may help. */
  function AfterError({ chat }: { chat: Chat }) {
    const agents = useLive(usePane(v).agents);
    const commands = useCommands(chat);
    const [busy, setBusy] = useState(false);
    const error = statusOf(chat) === 'failed' ? chat.messages.at(-1)?.error : undefined;
    const asked = chat.messages.findLast((m) => m.role === 'user');
    if (!error || !asked) return null;
    const isFull = /context[_ -]?(length|window|limit)|too many tokens|prompt is too long|max[_ -]?tokens/i.test(error);
    const isLimit = /\b429\b|rate[_ -]?limit|quota|limit reached|usage[_ -]?limit|too many requests|credits/i.test(error);
    const again = async (agent?: string) => {
      setBusy(true);
      try {
        const draft = await draftOf(chat, asked);
        if (agent) await v.base.call('chats.change-agent', { chat: chat.id, agent });
        await send(draft, chat, false);
      } catch (e) {
        problem.set({ chat: chat.id, text: (e as Error).message });
      } finally {
        setBusy(false);
      }
    };
    return (
      <div className="comp-after" role="group" aria-label="After the error">
        {isFull && commands.some((c) => c.name === 'compact') && <Button size="sm" variant="outline" disabled={busy} onClick={() => void send({ text: '/compact', chips: [] }, chat, false)}>Make room (/compact)</Button>}
        {isFull && <Button size="sm" variant="ghost" onClick={() => v.app.chat.set(null)}>New chat</Button>}
        <Button size="sm" variant={isFull ? 'ghost' : 'outline'} disabled={busy} onClick={() => void again()}>Try again</Button>
        {isLimit && agents.filter((a) => a.id !== chat.agent && a.missing === null).slice(0, 2).map((a) => <Button key={a.id} size="sm" variant="ghost" disabled={busy} title="It is told the end of what was said" onClick={() => void again(a.id)}>Go on with {a.title}</Button>)}
      </div>
    );
  }

  /** Messages that wait until the agent has finished. */
  function Queue({ chat }: { chat: Chat }) {
    const take = async (id: string) => {
      try {
        const draft = await draftOf(chat, chat.messages.find((m) => m.id === id)!);
        if (await v.base.call<boolean>('chats.take', { chat: chat.id, message: id })) putBack(chat.id, draft);
      } catch (error) {
        problem.set({ chat: chat.id, text: (error as Error).message });
      }
    };
    // The next one is on its way when nobody is being answered.
    if (!chat.run?.working || chat.waiting.length === 0) return null;
    return (
      <ul className="vn-queue" aria-label="Queued messages">
        {chat.waiting.map((id) => {
          const words = wordsOf(chat.messages.find((m) => m.id === id)!);
          return (
            <li key={id}>
              <span title={words}>{words}</span>
              <button type="button" onClick={() => void v.base.call('chats.now', { chat: chat.id, message: id })}>Send now</button>
              <button type="button" aria-label="Take back" title="Back into the field, to change it" onClick={() => void take(id)}><Pencil size={12} /></button>
              <button type="button" aria-label="Delete" title="Delete" onClick={() => void v.base.call('chats.take', { chat: chat.id, message: id })}><X size={12} /></button>
            </li>
          );
        })}
      </ul>
    );
  }

  function Usage({ chat }: { chat: Chat }) {
    const { ref, isOpen, setOpen, close } = usePopover();
    const commands = useCommands(chat);
    // What its maker has to say of the plan, which only the owner is told.
    const isOwner = useLive(v.client).kind === 'owner';
    const Plan = useLive(v.read(AgentUsage)).find(({ value }) => isOwner && value.agent === chat.agent)?.value.render;
    const Filled = useLive(v.read(AgentContext)).find(({ value }) => isOwner && value.agent === chat.agent)?.value.render;
    if (!chat.usage && !Plan) return null;
    const { used, size } = chat.usage ?? { used: 0, size: 1 };
    const percent = Math.min(100, Math.round((used / size) * 100));
    const short = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${Math.round(n / 1_000)}k` : String(n));
    const text = `${short(used)} / ${short(size)} (${percent}%)`;
    return (
      <div className="dt-context-wrap" ref={ref}>
        {Plan && <Plan chat={chat} isShort />}
        <button type="button" className="dt-context-bar-btn" data-tone={percent >= 90 ? 'danger' : percent >= 70 ? 'warn' : 'normal'} title={`Context: ${text}`} aria-label="Context usage" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
          <span className="dt-context-track"><span className="dt-context-fill" style={{ width: `${percent}%` }} /></span>
        </button>
        {isOpen && (
          <div ref={keepInView} className="dt-context-popover">
            <div className="dt-context-popover-title">Context Window</div>
            <div className="dt-context-popover-row"><span>Used</span><code>{chat.usage ? text : 'Nothing yet'}</code></div>
            {chat.usage && (Filled ? <Filled chat={chat} instead={<Guess chat={chat} short={short} />} /> : <Guess chat={chat} short={short} />)}
            {commands.some((c) => c.name === 'compact') && (
              <button type="button" className="dt-context-compact-btn" onClick={() => { close(); void send({ text: '/compact', chips: [] }, chat, false); }}>Compact context (/compact)</button>
            )}
            {Plan && <Plan chat={chat} isShort={false} />}
          </div>
        )}
      </div>
    );
  }

  interface MenuProps {
    onFiles(): void;
    onCommands(): void;
  }

  function PlusMenu({ onFiles, onCommands }: MenuProps) {
    const { isFocused } = usePane(v);
    const { ref, isOpen, setOpen, close } = usePopover();
    const more = [...useLive(v.read(ComposerMenu)).values()];
    const items = [
      ...more.map(({ key, feature: of, value }) => ({ ...value, id: key, of })),
      { id: 'files', title: 'Add files or photos', icon: Paperclip, key: 'u', run: onFiles },
      { id: 'commands', title: 'Slash commands', icon: SlashSquare, key: '/', run: onCommands },
    ] as Array<{ id: string; title: string; icon: typeof Paperclip; key?: string; of?: string; run(): void }>;
    const all = useRef(items);
    all.current = items;
    useEffect(() => {
      const onKey = (e: globalThis.KeyboardEvent) => {
        // The settings are above it.
        if (v.app.page.get() !== null || !isFocused.get()) return;
        const item = all.current.find((i) => i.key && isShortcut(e, i.key));
        if (!item) return;
        e.preventDefault();
        item.run();
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [isFocused]);
    return (
      <div className="dt-plus-wrap" ref={ref}>
        <button type="button" className="dt-plus-btn" data-open={isOpen} aria-label="Add to the message" aria-expanded={isOpen} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(!isOpen)}><Plus size={15} /></button>
        {isOpen && (
          <div ref={keepInView} className="dt-menu-popover" data-dir="up" role="menu">
            {items.map(({ id, title, icon: Icon, key, of, run }) => (
              <button key={id} {...{ [OF]: of }} type="button" className="dt-menu-item" role="menuitem" onClick={() => { close(); run(); }}>
                <Icon size={14} className="dt-menu-icon" /><span className="dt-menu-label">{title}</span>{key && <span className="dt-menu-hint">{shortcut(key)}</span>}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  function View({ chat }: { chat: Chat | null }) {
    const pane = usePane(v);
    const isFocused = useLive(pane.isFocused);
    const above = useLive(v.read(AboveComposer));
    const actions = useLive(v.read(ComposerAction));
    const pasted = useLive(v.read(Pasted));
    const footer = useLive(v.read(ComposerFooter));
    const places = useLive(v.read(ComposerPlace));
    const here = useLive(pane.here);
    const chats = useLive(v.chats.list);
    const kind = useLive(v.client).kind;
    const startFolder = useLive(v.app.folder);
    const folder = chat?.folder ?? startFolder;
    const next = useLive(alsoIn);
    const otherFolders = chat ? chat.folders : next;
    const setFolders = (folders: string[]) => {
      if (!chat) return alsoIn.set(folders);
      setError(null);
      void v.base.call('chats.work', { chat: chat.id, folders }).catch((e: Error) => setError(e.message));
    };
    const commands = useCommands(chat);
    const draftNow = useLive(pane.draft);
    const problemNow = useLive(problem);
    const error = problemNow?.chat === (chat?.id ?? null) ? problemNow.text : null;
    const setError = (text: string | null) => problem.set(text === null ? null : { chat: chat?.id ?? null, text });
    const [empty, setEmpty] = useState(true);
    const [lines, setLines] = useState<'one' | 'two' | 'more'>('one');
    const [word, setWord] = useState<(Word & { range: Range }) | null>(null);
    const [chosen, setChosen] = useState(0);
    const [isDropping, setDropping] = useState(false);
    const [picture, setPicture] = useState<string | null>(null);
    const field = useRef<HTMLDivElement>(null);
    const editor = useRef<Editor>(null!);
    const picker = useRef<HTMLInputElement>(null);
    /** Length of the text when it first did not fit into one line. */
    const wrapped = useRef<number | null>(null);
    // Never undefined, as for a chat that is only being made: the field would begin anew in the middle of a word.
    const broken = chats.find((c) => c.id === chat?.id)?.error ?? null;
    const isOwner = kind === 'owner';
    const runs = useLive(v.read(RunInChat));
    const mayRun = useLive(v.read(Shell))?.value.hear !== undefined && isOwner && runs !== null;
    const works = chat !== null && ['working', 'asks'].includes(statusOf(chat));

    const goes = useGoes(isOwner && chat && here === null ? chat.folder : null);
    const placeHere = useCallback((at: string) => placeOf(at, here), [here]);
    const place = usePlace(isOwner ? folder : '', here, `${works} ${chat?.messages.length} ${goes}`, placeHere);
    // While the agent is at it, there may be something to answer, or to stop.
    const isGone = chat !== null && !works && place?.gone === true;

    const measure = useCallback((draft: Draft) => {
      const at = field.current;
      // It is just being taken away.
      if (!at) return;
      const { length } = draft.text;
      const breaks = draft.text.split('\n').length - 1;
      // With two lines the field is wider, and the same text may fit into one again. So it goes back only when the text
      // gets shorter than it was then, and not with every letter.
      const wraps = wrapped.current !== null ? length >= wrapped.current : at.scrollHeight > 34;
      wrapped.current = length > 0 && wraps ? (wrapped.current ?? length) : null;
      setLines(breaks >= 2 || at.scrollHeight >= 64 ? 'more' : breaks > 0 || (wraps && length > 0) ? 'two' : 'one');
      setEmpty(length === 0);
    }, []);

    useEffect(() => {
      if (!field.current) return;
      // What this field has said itself does not come back to it.
      let own = pane.draft.get();
      const made = new Editor(field.current, {
        onChange: () => {
          own = made.read();
          pane.draft.set(own);
          measure(own);
          setWord(made.word());
          setChosen(0);
        },
        // In a very long text it is not worth the counting with every step.
        onMove: () => own.text.length < 20_000 && leave(),
        onOpenPicture: setPicture,
      });
      // Where the cursor was, for whoever comes back.
      const leave = () => {
        own = made.read();
        pane.draft.set(own);
      };
      editor.current = made;
      const hadFocus = document.activeElement === field.current;
      made.write(own);
      if (hadFocus) made.focus();
      const stop = pane.draft.subscribe(() => {
        const next = pane.draft.get();
        if (next === own) return;
        made.write(next);
        // What comes into the field of the other chat does not take the user there.
        if (pane.isFocused.get()) made.focus();
      });
      return () => {
        stop();
        made.destroy();
      };
    }, [broken, isGone, measure, pane]);
    useEffect(() => {
      if (!picture) return;
      const onKey = (e: globalThis.KeyboardEvent) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        setPicture(null);
      };
      window.addEventListener('keydown', onKey, true);
      return () => window.removeEventListener('keydown', onKey, true);
    }, [picture]);
    // What is open closes first, and has taken the key then. In a terminal it belongs to the program there.
    useEffect(() => {
      if (!works) return;
      const onKey = (e: globalThis.KeyboardEvent) => {
        if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing || e.keyCode === 229 || e.repeat || v.app.page.get() !== null || v.app.subagent.get()?.chat === chat!.id || !pane.isFocused.get()) return;
        if (e.target instanceof Element && e.target.closest('.term, [role=dialog], [role=menu], input, textarea')) return;
        e.preventDefault();
        void v.base.call('chats.stop', { chat: chat!.id }).catch((error: Error) => problem.set({ chat: chat!.id, text: error.message }));
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, [works, chat?.id, pane]);
    // Whoever opens a chat wants to write in it.
    useEffect(() => {
      // Unless they have gone to something else in it, such as with the Tab key.
      const now = document.activeElement;
      if (isFocused && !(now && now !== document.body && field.current?.closest('[data-pane]')?.contains(now))) editor.current?.focus();
    }, [chat?.id, isFocused]);

    const files = useFiles(folder, otherFolders, here, word?.sign === '@' ? word.text : null);
    const sources = useLive(v.read(MentionSource));
    const [others, setOthers] = useState<Suggestion[]>([]);
    const named = isOwner && word?.sign === '@' ? word.text : null;
    useEffect(() => {
      if (named === null) return setOthers([]);
      let late = false;
      void Promise.allSettled(sources.map(({ value }) => value.find(named))).then((all) => {
        if (!late) setOthers(all.flatMap((found, source) => (found.status === 'fulfilled' ? found.value.map(({ key, title, detail }) => ({ key, label: title, detail, isFile: true, source })) : [])));
      });
      return () => void (late = true);
    }, [named, sources]);
    const suggestions = useMemo<Suggestion[]>(() => {
      if (word?.sign === '@') {
        const all = files.map((path): Suggestion => ({ key: path, label: path.split('/').at(-1)!, detail: path.split('/').slice(0, -1).join('/'), isFile: true }));
        // Before the end of a long list of files, or nobody would find them.
        return [...all.slice(0, 6), ...others, ...all.slice(6)];
      }
      if (word?.sign !== '/') return [];
      return matching(commands, word.text).map(({ name, about, hint }) => ({ key: name, label: name, about, usage: hint && `/${name} ${hint}`, isFile: false }));
    }, [word, files, others, commands]);
    const at = Math.min(chosen, Math.max(0, suggestions.length - 1));
    // Without any, a slash is only a slash.
    const suggests = word !== null && (word.sign === '@' || suggestions.length > 0);

    const take = (index: number) => {
      const { key, isFile, source } = suggestions[index]!;
      if (source !== undefined) {
        const { range } = word!;
        // The field stands still for this moment: what is typed next comes after it.
        void sources[source]!.value.take(key).then((chip) => editor.current.insert(`${CHIP} `, [chip], range), (e: Error) => setError(e.message));
      } else if (isFile) editor.current.insert(`${CHIP} `, [{ kind: 'path', path: key }], word!.range);
      else editor.current.insert(`/${key} `, [], word!.range);
      setWord(null);
    };
    const submit = async (now: boolean) => {
      const { text, chips } = editor.current.read();
      const more = v.read(BeforeSend).get().map((b) => b.value().trim()).filter(Boolean).join(' ');
      const draft: Draft = { text: more && text.trim() ? `${text.trimEnd()} ${more}` : text + more, chips };
      if (isEmpty(draft)) return;
      pane.draft.set(NOTHING);
      const [, name, rest = ''] = /^\s*\/(\S+)(?:\s+([\s\S]*))?$/.exec(draft.text) ?? [];
      const typed = mayRun && draft.chips.length === 0 ? commandsIn(draft.text) : null;
      if (typed) {
        const id = chat?.id ?? null;
        setError(null);
        void v.read(RunInChat).get()!.value(id, typed).catch((e: Error) => problem.set({ chat: id, text: e.message }));
        return;
      }
      const own = name && draft.chips.length === 0 ? commands.find((c) => c.name === name && c.run) : undefined;
      if (own) {
        const id = chat?.id ?? null;
        setError(null);
        try {
          await own.run!(rest.trim(), id);
        } catch (e) {
          putBack(id, draft);
          problem.set({ chat: id, text: e instanceof Error ? e.message : String(e) });
        }
        return;
      }
      await send(draft, chat, now && works);
    };
    const addFiles = (list: Iterable<File>, place?: Range) =>
      void readFiles([...list]).then(({ chips, refused }) => {
        if (chips.length > 0) editor.current.insert(chips.map(() => `${CHIP} `).join(''), chips, place);
        setError(refused.length > 0 ? refused.join(' ') : null);
      });

    // Where the user would write it. What was once put aside does not come back.
    const [notWanted, setNotWanted] = useState<string | null>(null);
    const suggested = chat && isOwner && !works && empty && chat.suggested !== notWanted ? chat.suggested : null;

    const onKeyDown = (e: KeyboardEvent) => {
      // Enter ends a word of another language, and not the message.
      // Safari says so only by this number.
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      if ((isMac ? e.metaKey : e.ctrlKey) && !e.altKey && (e.code === 'KeyZ' || (!isMac && e.code === 'KeyY'))) {
        e.preventDefault();
        return editor.current.undo(e.shiftKey || e.code === 'KeyY');
      }
      if (suggests) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          return setWord(null);
        }
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        if (step && suggestions.length > 0) {
          e.preventDefault();
          return setChosen((at + step + suggestions.length) % suggestions.length);
        }
        if ((e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) && suggestions.length > 0) {
          e.preventDefault();
          return take(at);
        }
      }
      if (suggested !== null && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'Tab' || e.key === 'Escape')) {
        e.preventDefault();
        setNotWanted(suggested);
        if (e.key === 'Tab') editor.current.insert(suggested);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void submit(e.metaKey || e.ctrlKey);
      }
    };
    const onDrop = (e: DragEvent) => {
      setDropping(false);
      const isFiles = e.dataTransfer.files.length > 0 && !editor.current.isMoving;
      if (!isFiles && !editor.current.isMoving) return;
      e.preventDefault();
      if (isFiles) addFiles(e.dataTransfer.files, editor.current.placeAt(e.clientX, e.clientY));
      else editor.current.drop(e.clientX, e.clientY);
    };

    if (broken) return <div className="comp dt-composer-wrap"><p role="alert">{broken}</p></div>;
    if (isGone) return <div className="comp dt-composer-wrap"><p role="status" className="comp-gone">The folder of this chat is gone, so it can only be read.</p></div>;
    const isWelcome = chat === null;
    const typed = !empty;
    const hint = /^\/(\S+)\s+$/.exec(draftNow.text)?.[1];
    const usage = hint && commands.find((c) => c.name === hint)?.hint;
    return (
      <div className="comp dt-composer-wrap">
        <All entries={above} props={{ chat }} />
        {chat && <AfterError chat={chat} />}
        {chat && <Queue chat={chat} />}
        {error && <p role="alert">{error}</p>}
        <div
          className="dt-composer-box"
          data-layout={isWelcome ? 'welcome' : 'docked'}
          data-file-drop={isDropping}
          onDragOver={(e) => {
            if (!editor.current.isMoving && !e.dataTransfer.types.includes('Files')) return;
            e.preventDefault();
            setDropping(!editor.current.isMoving);
          }}
          onDragLeave={(e) => e.currentTarget.contains(e.relatedTarget as Node | null) || setDropping(false)}
          onDrop={onDrop}
        >
          <input ref={picker} type="file" multiple hidden onChange={(e) => { addFiles(e.target.files!); e.target.value = ''; }} />
          {suggests && (
            <Suggest title={word.sign === '@' ? (sources.length > 0 ? 'Files and chats' : 'Project files') : 'Commands'} items={suggestions} empty="Nothing of this name" chosen={at} onChoose={setChosen} onTake={take} />
          )}
          {mayRun && draftNow.chips.length === 0 && draftNow.text.startsWith('!') && !suggests && <div className="dt-cmd-hint-bar" aria-live="polite"><code>!</code><span>{commandsIn(draftNow.text) ? 'Runs in the terminal when you send it' : 'Write a command to run in the terminal'}</span></div>}
          {usage && !suggests && <div className="dt-cmd-hint-bar" aria-live="polite"><code>/{hint}</code><span>{usage}</span></div>}
          <div className={`dt-composer ${isWelcome ? 'dt-composer-welcome' : 'dt-composer-docked'}`} data-multiline={isWelcome || lines !== 'one'} data-side-lines={isWelcome || lines === 'more'}>
            {['top', 'bottom', 'left', 'right'].map((side) => <span key={side} className={`dt-xhair dt-xhair-${side}`} aria-hidden="true" />)}
            {/* The same elements for one line and for several: what is typed lives in the page itself. */}
            <div className="vn-composer-fields">
              <PlusMenu
                onFiles={() => picker.current!.click()}
                onCommands={() => { if (isEmpty(editor.current.read())) editor.current.write(NOTHING); editor.current.insert('/'); }}
              />
              <div
                ref={field}
                className="dt-composer-editor"
                contentEditable
                suppressContentEditableWarning
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="off"
                role="textbox"
                aria-multiline="true"
                aria-label="Message"
                data-suggested={suggested !== null || undefined}
                data-placeholder={suggested !== null ? suggested : works ? `Enter to queue · ${isMac ? '⌘↵' : 'Ctrl↵'} to send now` : isWelcome ? 'Say what to do, or ask for anything' : 'Type / for commands, @ for files'}
                data-empty={!typed}
                onInput={() => { const draft = editor.current.read(); if (draft.text === '\n') field.current!.replaceChildren(); editor.current.changed(); }}
                onKeyUp={(e) => ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) && setWord(editor.current.word())}
                onMouseUp={() => setWord(editor.current.word())}
                onBlur={() => setWord(null)}
                onKeyDown={onKeyDown}
                onPaste={(e) => {
                  e.preventDefault();
                  if (e.clipboardData.files.length > 0) addFiles(e.clipboardData.files);
                  else if (!typed && pasted.some(({ value }) => value(e.clipboardData.getData('text/plain')))) return;
                  // Only the words: what they looked like elsewhere is of no use to the agent.
                  else editor.current.insert(e.clipboardData.getData('text/plain').replaceAll('\r\n', '\n').replaceAll(CHIP, ''));
                }}
              />
              <div className="dt-composer-actions">
                {suggested !== null && <button type="button" className="comp-tab" aria-label={`Take over: ${suggested}`} title="Take it over (Tab)" onMouseDown={(e) => e.preventDefault()} onClick={() => { setNotWanted(suggested); editor.current.insert(suggested); }}>Tab</button>}
                <All entries={actions} props={{ chat }} />
                {typed && (
                  <button type="button" className="dt-send-btn" aria-label="Send" title={works ? 'Queue (Enter)' : 'Send (Enter)'} onMouseDown={(e) => e.preventDefault()} onClick={() => void submit(false)}><ArrowUp size={15} strokeWidth={2.25} /></button>
                )}
                {works && <button type="button" className="dt-mic-btn dt-stop-pill" aria-label="Stop" title="Stop (Esc)" onClick={() => void v.base.call('chats.stop', { chat: chat.id })}><Square size={12} /></button>}
              </div>
            </div>
          </div>
          <div className="dt-footer-bar">
            <div className="dt-footer-left">
              <div className="vn-env-breadcrumb">
                <All entries={places} props={{ chat }} />
                {/* A page belongs to one project, and there is nothing to choose. */}
                {isOwner && <><FolderPicker key={`folder ${here}`} folder={folder} recent={[...new Set([startFolder, ...chats.filter((c) => hostOf(c.id) === here).map((c) => c.folder)])].filter(Boolean).slice(0, 5)} onChoose={isWelcome ? (path) => v.app.folder.set(path) : null} others={otherFolders} onOthers={chat && works ? null : setFolders} list={(at) => listFolders(at, here)} pick={here === null && isApplication ? pickFolder : null} />
                {place?.branch && <Branch name={place.branch} />}</>}
              </div>
            </div>
            <div className="dt-footer-right">
              <All entries={footer} props={{ chat }} />
              {chat && <Usage chat={chat} />}
            </div>
          </div>
        </div>
        {picture && <button type="button" className="comp-picture" aria-label="Close the picture" onClick={() => setPicture(null)}><img src={picture} alt="" /></button>}
      </div>
    );
  }
  v.add(SendMessage, async (text, id) => {
    const chat = id === null ? null : v.chats.live(id).get();
    if (chat && !chat.id) throw new Error('This chat is not there');
    await send({ text, chips: [] }, chat, false);
    // What went wrong is told at the field already.
    const wrong = problem.get();
    if (wrong) throw new Error(wrong.text);
    return id ?? v.app.chat.get()!;
  });
  v.add(Composer, View);
});
