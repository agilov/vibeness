import { ArrowUp, Paperclip, Plus, SlashSquare, Square, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { All, CHIP, Composer, feature, keepInView, statusOf, useLive, usePopover, wordsOf, type AgentCommand, type Chat, type Draft, type NewChip } from '@vibeness/sdk/window';
import { AboveComposer, ComposerAction, ComposerFooter, ComposerMenu } from './api.ts';
import { Editor, type Word } from './editor.ts';
import { readFiles } from './files.ts';
import { Branch, FolderPicker, type Listing } from './folder.tsx';
import { matching, Suggest, type Suggestion } from './suggest.tsx';
import './composer.css';

const NOTHING: Draft = { text: '', chips: [] };
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const withKey = (key: string) => (isMac ? `⌘ ${key.toUpperCase()}` : `Ctrl ${key.toUpperCase()}`);
const isShortcut = (e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) => (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey;
const isEmpty = ({ text, chips }: Draft) => chips.length === 0 && text.trim() === '';

export default feature((v) => {
  /** What was not sent stays with its chat. */
  const drafts = new Map<string | null, Draft>();
  let current = v.app.chat.get();
  v.onStop(
    v.app.chat.subscribe(() => {
      drafts.set(current, v.app.draft.get());
      current = v.app.chat.get();
      v.app.draft.set(drafts.get(current) ?? NOTHING);
    }),
  );

  /** The agent that was chosen may be gone by now. */
  const beginning = () => {
    const { agent, wants } = v.app.start.get();
    if (agent !== undefined && !v.base.agents.get().some((a) => a.id === agent)) return {};
    // Nothing chosen: the profile says what new chats begin with.
    return { agent, ...(Object.keys(wants).length > 0 && { wants }) };
  };

  const send = async (draft: Draft, chat: Chat | null, now: boolean): Promise<void> => {
    const text = draft.text.trim();
    const title = wordsOf({ parts: [{ type: 'text', text }], chips: draft.chips.map((c) => (c.kind === 'file' ? { ...c, id: '' } : c)) });
    const id = chat?.id ?? (await v.base.call<string>('chats.create', { folder: v.app.folder.get(), title: title.replace(/\s+/g, ' ').trim().slice(0, 60), ...beginning() }));
    try {
      const message = await v.base.call<string>('chats.send', { chat: id, text, chips: draft.chips });
      if (now) await v.base.call('chats.now', { chat: id, message });
    } finally {
      if (!chat && v.app.chat.get() === null) {
        // What was typed in the meantime is for the chat that has just begun.
        drafts.set(id, v.app.draft.get());
        v.app.draft.set(NOTHING);
        v.app.chat.set(id);
      }
    }
  };

  const branchOf = (folder: string) => v.call<string | null>('branch', { folder });
  const listFolders = (at: string) => v.call<Listing>('folders', { at });

  function useCommands(chat: Chat | null): AgentCommand[] {
    const agents = useLive(v.base.agents);
    const { agent } = useLive(v.app.start);
    if (chat && chat.commands.length > 0) return chat.commands;
    return (agents.find((a) => a.id === (chat ? chat.agent : agent)) ?? agents[0])?.commands ?? [];
  }

  function useFiles(folder: string, query: string | null): string[] {
    const [found, setFound] = useState<string[]>([]);
    useEffect(() => {
      if (query === null) return;
      let late = false;
      const timer = setTimeout(() => void v.call<string[]>('files', { folder, query }).then((files) => late || setFound(files), () => late || setFound([])), 60);
      return () => {
        late = true;
        clearTimeout(timer);
      };
    }, [folder, query]);
    return query === null ? [] : found;
  }

  /** Messages that wait until the agent has finished. */
  function Queue({ chat }: { chat: Chat }) {
    const take = async (id: string) => {
      const message = chat.messages.find((m) => m.id === id)!;
      if (!(await v.base.call<boolean>('chats.take', { chat: chat.id, message: id }))) return;
      // Its files are with the core already; the words go back where they came from, if there is room.
      if (isEmpty(v.app.draft.get()) && !message.chips?.some((c) => c.kind === 'file')) v.app.draft.set({ text: message.parts.map((p) => (p.type === 'text' ? p.text : '')).join(''), chips: (message.chips ?? []) as NewChip[] });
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
              <button type="button" aria-label="Take back" title="Take back" onClick={() => void take(id)}><X size={12} /></button>
            </li>
          );
        })}
      </ul>
    );
  }

  function Usage({ chat }: { chat: Chat }) {
    const { ref, isOpen, setOpen, close } = usePopover();
    const commands = useCommands(chat);
    if (!chat.usage) return null;
    const { used, size } = chat.usage;
    const percent = Math.min(100, Math.round((used / size) * 100));
    const short = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${Math.round(n / 1_000)}k` : String(n));
    const text = `${short(used)} / ${short(size)} (${percent}%)`;
    return (
      <div className="dt-context-wrap" ref={ref}>
        <button type="button" className="dt-context-bar-btn" data-tone={percent >= 90 ? 'danger' : percent >= 70 ? 'warn' : 'normal'} title={`Context: ${text}`} aria-label="Context usage" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
          <span className="dt-context-track"><span className="dt-context-fill" style={{ width: `${percent}%` }} /></span>
        </button>
        {isOpen && (
          <div ref={keepInView} className="dt-context-popover">
            <div className="dt-context-popover-title">Context Window</div>
            <div className="dt-context-popover-row"><span>Used</span><code>{text}</code></div>
            {commands.some((c) => c.name === 'compact') && (
              <button type="button" className="dt-context-compact-btn" onClick={() => { close(); void send({ text: '/compact', chips: [] }, chat, false); }}>Compact context (/compact)</button>
            )}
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
    const { ref, isOpen, setOpen, close } = usePopover();
    const more = [...useLive(v.read(ComposerMenu)).values()];
    const items = [
      ...more.map(({ key, value }) => ({ ...value, id: key })),
      { id: 'files', title: 'Add files or photos', icon: Paperclip, key: 'u', run: onFiles },
      { id: 'commands', title: 'Slash commands', icon: SlashSquare, key: '/', run: onCommands },
    ] as Array<{ id: string; title: string; icon: typeof Paperclip; key?: string; run(): void }>;
    const all = useRef(items);
    all.current = items;
    useEffect(() => {
      const onKey = (e: globalThis.KeyboardEvent) => {
        const item = isShortcut(e) && all.current.find((i) => i.key === e.key.toLowerCase());
        if (!item) return;
        e.preventDefault();
        item.run();
      };
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }, []);
    return (
      <div className="dt-plus-wrap" ref={ref}>
        <button type="button" className="dt-plus-btn" data-open={isOpen} aria-label="Add to the message" aria-expanded={isOpen} onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(!isOpen)}><Plus size={15} /></button>
        {isOpen && (
          <div ref={keepInView} className="dt-menu-popover" data-dir="up" role="menu">
            {items.map(({ id, title, icon: Icon, key, run }) => (
              <button key={id} type="button" className="dt-menu-item" role="menuitem" onClick={() => { close(); run(); }}>
                <Icon size={14} className="dt-menu-icon" /><span className="dt-menu-label">{title}</span>{key && <span className="dt-menu-hint">{withKey(key)}</span>}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  function View({ chat }: { chat: Chat | null }) {
    const above = useLive(v.read(AboveComposer));
    const actions = useLive(v.read(ComposerAction));
    const footer = useLive(v.read(ComposerFooter));
    const chats = useLive(v.base.chats);
    const kind = useLive(v.base.client).kind;
    const startFolder = useLive(v.app.folder);
    const folder = chat?.folder ?? startFolder;
    const commands = useCommands(chat);
    const draftNow = useLive(v.app.draft);
    const [error, setError] = useState<string | null>(null);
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
    const broken = chats.find((c) => c.id === chat?.id)?.error;
    const works = chat !== null && ['working', 'asks'].includes(statusOf(chat));

    const measure = useCallback((draft: Draft) => {
      const at = field.current!;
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
      let own = v.app.draft.get();
      const made = new Editor(field.current, {
        onChange: () => {
          own = made.read();
          v.app.draft.set(own);
          measure(own);
          setWord(made.word());
          setChosen(0);
        },
        onOpenPicture: setPicture,
      });
      editor.current = made;
      made.write(own);
      const stop = v.app.draft.subscribe(() => {
        const next = v.app.draft.get();
        if (next === own) return;
        made.write(next);
        made.focus();
      });
      return () => {
        stop();
        made.destroy();
      };
    }, [broken, measure]);
    // Whoever opens a chat wants to write in it.
    useEffect(() => editor.current?.focus(), [chat?.id]);

    const files = useFiles(folder, word?.sign === '@' ? word.text : null);
    const suggestions = useMemo<Suggestion[]>(() => {
      if (word?.sign === '@') return files.map((path) => ({ key: path, label: path.split('/').at(-1)!, detail: path.split('/').slice(0, -1).join('/'), isFile: true }));
      if (word?.sign !== '/') return [];
      return matching(commands, word.text).map(({ name, about, hint }) => ({ key: name, label: name, about, usage: hint && `/${name} ${hint}`, isFile: false }));
    }, [word, files, commands]);
    const at = Math.min(chosen, Math.max(0, suggestions.length - 1));
    // Without any, a slash is only a slash.
    const suggests = word !== null && (word.sign === '@' || suggestions.length > 0);

    const take = (index: number) => {
      const { key, isFile } = suggestions[index]!;
      if (isFile) editor.current.insert(`${CHIP} `, [{ kind: 'path', path: key }], word!.range);
      else editor.current.insert(`/${key} `, [], word!.range);
      setWord(null);
    };
    const submit = async (now: boolean) => {
      const draft = editor.current.read();
      if (isEmpty(draft)) return;
      v.app.draft.set(NOTHING);
      setError(null);
      try {
        await send(draft, chat, now && works);
      } catch (e) {
        // The core may be on its way back: nothing that was typed is lost.
        if (isEmpty(v.app.draft.get())) v.app.draft.set(draft);
        setError(e instanceof Error ? e.message : String(e));
      }
    };
    const addFiles = (list: Iterable<File>, place?: Range) =>
      void readFiles([...list]).then(({ chips, refused }) => {
        if (chips.length > 0) editor.current.insert(chips.map(() => `${CHIP} `).join(''), chips, place);
        setError(refused.length > 0 ? refused.join(' ') : null);
      });

    const onKeyDown = (e: KeyboardEvent) => {
      // Enter ends a word of another language, and not the message.
      if (e.nativeEvent.isComposing) return;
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
    const isWelcome = chat === null && kind === 'owner';
    const typed = !empty;
    const hint = /^\/(\S+)\s+$/.exec(draftNow.text)?.[1];
    const usage = hint && commands.find((c) => c.name === hint)?.hint;
    return (
      <div className="comp dt-composer-wrap">
        <All entries={above} props={{ chat }} />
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
            <Suggest title={word.sign === '@' ? 'Project files' : 'Commands'} items={suggestions} empty="No matching files" chosen={at} onChoose={setChosen} onTake={take} />
          )}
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
                data-placeholder={works ? `Enter to queue · ${isMac ? '⌘↵' : 'Ctrl↵'} to send now` : isWelcome ? 'Describe a task, or ask for anything' : 'Type / for commands, @ for files'}
                data-empty={!typed}
                onInput={() => { const draft = editor.current.read(); if (draft.text === '\n') field.current!.replaceChildren(); editor.current.changed(); }}
                onKeyUp={(e) => ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) && setWord(editor.current.word())}
                onMouseUp={() => setWord(editor.current.word())}
                onBlur={() => setWord(null)}
                onKeyDown={onKeyDown}
                onPaste={(e) => {
                  e.preventDefault();
                  if (e.clipboardData.files.length > 0) addFiles(e.clipboardData.files);
                  // Only the words: what they looked like elsewhere is of no use to the agent.
                  else editor.current.insert(e.clipboardData.getData('text/plain').replaceAll('\r\n', '\n').replaceAll(CHIP, ''));
                }}
              />
              <div className="dt-composer-actions">
                <All entries={actions} props={{ chat }} />
                {typed && (
                  <button type="button" className="dt-send-btn" aria-label="Send" title={works ? 'Queue (Enter)' : 'Send (Enter)'} onMouseDown={(e) => e.preventDefault()} onClick={() => void submit(false)}><ArrowUp size={15} strokeWidth={2.25} /></button>
                )}
                {works && <button type="button" className="dt-mic-btn dt-stop-pill" aria-label="Stop" title="Stop" onClick={() => void v.base.call('chats.stop', { chat: chat.id })}><Square size={12} /></button>}
              </div>
            </div>
          </div>
          <div className="dt-footer-bar">
            <div className="dt-footer-left">
              <div className="vn-env-breadcrumb">
                {kind !== 'guest' && <FolderPicker folder={folder} recent={[...new Set([startFolder, ...chats.map((c) => c.folder)])].filter(Boolean).slice(0, 5)} onChoose={isWelcome ? (path) => v.app.folder.set(path) : null} list={listFolders} />}
                {kind !== 'guest' && <Branch folder={folder} news={`${works} ${chat?.messages.length}`} ask={branchOf} />}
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
  v.add(Composer, View);
});
