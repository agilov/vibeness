import { Button } from '@vibeness/ui';
import { codeLines, CopyButton, languageOfFile, Markdown, Pdf } from '@vibeness/markdown';
import { ArrowLeft, Clipboard, Code, Eye, File, FileText, Folder, FolderOpen, Link, MoreHorizontal, PanelRightOpen, Paperclip, Pencil, SquarePen } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { All, cell, ChatSection, copyText, feature, FileLinks, hostOf, isMac, Panel, useDerived, useLive, withChip, type Chat } from '@vibeness/sdk/window/internal';
import { OverWindow, type NamedFile } from '@vibeness/sdk/window/preview';
import { CHANGED, type Known, type Shown } from './types.ts';
import './files.css';

/** Drawn at once. A file is read further by scrolling, and nobody waits for the lines below. */
const STEP = 1_500;
/** What was not there may have been written since. */
const AGAIN_MS = 10_000;

interface Opened extends NamedFile {
  chat: string;
  /** Also the same file, asked for once more. */
  nth: number;
}

/** Could it be a file at all? Most words in the font of code are none, and nobody is asked about them. */
const mayBeFile = (text: string) =>
  text.length < 300 && !/[\n<>|"'`*?{}()=;,$]|:\/\/|^-|\s{2}/.test(text) && (/^(?:~|\.{1,2})?[\\/]?[\w@.+ -]+(?:[\\/][\w@.+[\] -]+)+[\\/]?(?::\d+(?:[:-]\d+)?)?$/.test(text) || /^\.?[\w@+-][\w@.+-]*\.[a-z][a-z\d]{0,9}(?::\d+(?:[:-]\d+)?)?$/i.test(text));

const nameOf = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
const sizeOf = (bytes: number) => (bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} kB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** Files that the agent has changed or was asked to, the last one first. */
function touched(chat: Chat): string[] {
  const all = new Set<string>();
  const inside = (path: string) => (path.startsWith(`${chat.folder}/`) ? path.slice(chat.folder.length + 1) : path);
  for (const { messages } of [chat, ...chat.subagents])
    for (const part of messages.flatMap((m) => m.parts)) {
      if (part.type !== 'tool' || part.status === 'failed') continue;
      const paths = part.diffs?.length ? part.diffs.map((d) => d.path) : part.kind === 'edit' ? (part.files ?? []) : [];
      for (const path of paths.map(inside)) {
        all.delete(path);
        all.add(path);
      }
    }
  return [...all].reverse();
}

const shortOf = (url: string) => url.replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/$/, '');
/** Addresses in the answers, the last one first. Those of this computer are of commands that run, or did. */
function linksIn(chat: Chat): Array<{ url: string; title: string }> {
  const all = new Map<string, string>();
  for (const { role, parts } of chat.messages)
    for (const part of role === 'agent' ? parts : []) {
      if (part.type !== 'text') continue;
      // In code, an address is an example.
      for (const [, title, named, bare] of part.text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g, '').matchAll(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>()[\]"'*]+)/g)) {
        const url = (named ?? bare!).replace(/[.,;:!?]+$/, '');
        if (!URL.canParse(url) || /^(?:localhost|127\.|\[::1\]|0\.0\.0\.0)/.test(new URL(url).hostname)) continue;
        const known = all.get(url);
        all.delete(url);
        all.set(url, title ?? known ?? shortOf(url));
      }
    }
  return [...all].map(([url, title]) => ({ url, title })).reverse();
}

export default feature((v) => {
  const PANEL = `${v.id}.panel`;
  const opened = cell<Opened | null>(null);
  const known = cell(0);
  const answers = new Map<string, { file: NamedFile | null; at: number }>();
  const asked = new Map<string, { here: string | null; folder: string; names: Set<string> }>();
  /** The same folder on another computer is another one. */
  const placeOf = ({ id, folder }: Chat) => `${hostOf(id) ?? ''}\n${folder}`;
  let timer: ReturnType<typeof setTimeout> | undefined;
  v.onStop(() => clearTimeout(timer));

  /** Many words are asked about while one answer is drawn, so all of them go together. */
  const ask = () => {
    timer = undefined;
    for (const [place, { here, folder, names }] of asked) {
      const all = [...names];
      const keep = (found: Known) => {
        for (const name of all) answers.set(`${place}\n${name}`, { file: found?.[name] ?? null, at: Date.now() });
        if (all.some((name) => found?.[name])) known.set(known.get() + 1);
      };
      void v.call<Known>('known', { folder, names: all }, here).then(keep, () => keep({}));
    }
    asked.clear();
  };
  const fileOf = (chat: Chat, text: string): NamedFile | null => {
    if (!mayBeFile(text)) return null;
    const answer = answers.get(`${placeOf(chat)}\n${text}`);
    if (!answer || (!answer.file && Date.now() - answer.at > AGAIN_MS)) {
      const place = placeOf(chat);
      if (!asked.has(place)) asked.set(place, { here: hostOf(chat.id), folder: chat.folder, names: new Set() });
      asked.get(place)!.names.add(text);
      timer ??= setTimeout(ask, 40);
    }
    return answer?.file ?? null;
  };

  const open = (chat: Chat, file: NamedFile) => {
    opened.set({ ...file, chat: chat.aside ?? chat.id, nth: (opened.get()?.nth ?? 0) + 1 });
    v.app.panel.set(PANEL);
  };
  const attach = (chat: string, { path }: NamedFile, isFolder = false) => {
    const own = v.app.draftOf(chat);
    own.set(withChip(own.get(), { kind: 'path', path, ...(isFolder && { folder: true }) }));
  };

  const problem = cell<string | null>(null);
  let ends: ReturnType<typeof setTimeout> | undefined;
  v.onStop(() => clearTimeout(ends));
  const attempt = (work: Promise<unknown>) =>
    void work.catch((e: Error) => {
      problem.set(e.message);
      clearTimeout(ends);
      ends = setTimeout(() => problem.set(null), 8_000);
    });

  const menu = cell<{ chat: Chat; file: NamedFile; x: number; y: number } | null>(null);
  /** What can be done with a file. Only this computer has an editor and a Finder for it. */
  const actionsFor = (chat: Chat, file: NamedFile) => {
    const args = { folder: chat.folder, file: file.path, line: file.line };
    return [
      { title: 'Add to the message', icon: Paperclip, run: () => attach(chat.aside ?? chat.id, file) },
      ...(v.app.here.get() === null
        ? [
            { title: 'Open in the editor', icon: SquarePen, run: () => attempt(v.call('edit', args)) },
            { title: isMac ? 'Show in Finder' : 'Show the folder', icon: FolderOpen, run: () => attempt(v.call('reveal', args)) },
          ]
        : []),
      { title: 'Copy path', icon: Clipboard, run: () => attempt(v.call<string>('whole', args).then(copyText)) },
      { title: 'Copy relative path', icon: Clipboard, run: () => attempt(copyText(file.path)) },
    ];
  };

  function FileMenu() {
    const now = useLive(menu);
    const box = useRef<HTMLDivElement>(null);
    useEffect(() => {
      if (!now) return;
      const before = document.activeElement;
      const close = () => menu.set(null);
      const items = () => [...(box.current?.querySelectorAll('button') ?? [])];
      const { right } = document.body.getBoundingClientRect();
      const { width, height } = box.current!.getBoundingClientRect();
      box.current!.style.left = `${Math.max(8, Math.min(now.x, right - width - 8))}px`;
      box.current!.style.top = `${Math.max(8, Math.min(now.y, window.innerHeight - height - 8))}px`;
      items()[0]?.focus({ preventScroll: true });
      const onKey = (e: KeyboardEvent) => {
        const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
        const all = items();
        if (step) all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length]?.focus();
        else if (e.key === 'Escape') {
          close();
          if (before instanceof HTMLElement) before.focus({ preventScroll: true });
        } else return;
        e.preventDefault();
        e.stopPropagation();
      };
      const onDown = (e: MouseEvent) => box.current?.contains(e.target as Node) || close();
      document.addEventListener('keydown', onKey, true);
      document.addEventListener('mousedown', onDown);
      window.addEventListener('blur', close);
      return () => {
        document.removeEventListener('keydown', onKey, true);
        document.removeEventListener('mousedown', onDown);
        window.removeEventListener('blur', close);
      };
    }, [now]);
    if (!now) return null;
    const items = [{ title: 'Open', icon: PanelRightOpen, run: () => open(now.chat, now.file) }, ...actionsFor(now.chat, now.file)];
    return (
      <div ref={box} className="files-menu" role="menu" aria-label={now.file.path}>
        {items.map(({ title, icon: Sign, run }) => (
          <button key={title} type="button" role="menuitem" className="vx-menu-item" onClick={() => { menu.set(null); run(); }}><Sign size={13} className="vx-menu-icon" /><span className="vx-menu-title">{title}</span></button>
        ))}
      </div>
    );
  }
  const Problem = () => {
    const now = useLive(problem);
    return now && <p role="alert" className="files-problem">{now}</p>;
  };

  /** What is in the file, and again whenever it changes. */
  function useFile(folder: string, file: string): { shown: Shown | null; error: string | null; again(): void } {
    const [state, setState] = useState<{ shown: Shown | null; error: string | null }>({ shown: null, error: null });
    const now = useRef(() => {});
    useEffect(() => {
      let late = false;
      let at: number | undefined;
      let busy = false;
      const look = () => {
        if (busy || document.hidden) return;
        busy = true;
        void v.call<Shown | null>('read', { folder, file, at }).then(
          (shown) => {
            if (late || !shown) return;
            at = shown.at;
            setState({ shown, error: null });
          },
          (e: Error) => {
            at = undefined;
            if (!late) setState({ shown: null, error: e.message });
          },
        ).finally(() => (busy = false));
      };
      now.current = look;
      look();
      const timer = setInterval(look, 2_000);
      return () => {
        late = true;
        clearInterval(timer);
      };
    }, [folder, file]);
    return { ...state, again: () => now.current() };
  }

  function Lines({ text, language, line, nth }: { text: string; language: string | null; line?: number; nth: number }) {
    const all = useMemo(() => codeLines(text.replace(/\n$/, ''), language), [text, language]);
    const [most, setMost] = useState(STEP);
    const box = useRef<HTMLDivElement>(null);
    const count = Math.max(most, line ? line + 200 : 0);
    useEffect(() => {
      if (line) box.current?.querySelector(`[data-line="${line}"]`)?.scrollIntoView({ block: 'center' });
    }, [line, nth]);
    return (
      <div ref={box} className="files-lines" style={{ '--digits': String(all.length).length } as React.CSSProperties}>
        {all.slice(0, count).map((said, i) => <div key={i} data-line={i + 1} data-wanted={i + 1 === line || undefined}>{Array.isArray(said) && said.length === 0 ? '\n' : said}</div>)}
        {all.length > count && <Button size="sm" variant="ghost" onClick={() => setMost(count + STEP * 4)}>Show more lines</Button>}
      </div>
    );
  }

  /** What was typed and not saved, by the file. It stays while something else is shown. */
  const unsaved = cell<Record<string, { text: string; at: number }>>({});
  const keepUnsaved = (key: string, now: { text: string; at: number } | null) => {
    const { [key]: _, ...others } = unsaved.get();
    unsaved.set(now ? { ...others, [key]: now } : others);
  };

  function Editor({ chat, file, shown, onEnd }: { chat: Chat; file: Opened; shown: Extract<Shown, { kind: 'text' }>; onEnd(): void }) {
    const key = `${chat.id}\n${file.path}`;
    const { text, at } = useLive(unsaved)[key]!;
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const field = useRef<HTMLTextAreaElement>(null);
    const language = languageOfFile(file.path);
    const lines = useMemo(() => codeLines(text, language), [text, language]);
    const isStale = shown.at !== at;
    useEffect(() => {
      const { current } = field;
      if (!current) return;
      const from = file.line ? text.split('\n').slice(0, file.line - 1).join('\n').length + 1 : 0;
      current.focus({ preventScroll: true });
      current.setSelectionRange(from, from);
    }, []);
    const save = async (anyway = false) => {
      if (busy) return;
      setBusy(true);
      try {
        await v.call<number>('write', { folder: chat.folder, file: file.path, text, at: anyway ? null : at });
        keepUnsaved(key, null);
        onEnd();
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy(false);
      }
    };
    const onKey = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.nativeEvent.isComposing) return;
      if (e.key === 's' && (isMac ? e.metaKey : e.ctrlKey)) void save();
      // As one step that can be undone. With Shift, it leads on to the next button as everywhere.
      else if (e.key === 'Tab' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) document.execCommand('insertText', false, /^\t/m.test(text) ? '\t' : /^ {4}\S/m.test(text) && !/^ {2}\S/m.test(text) ? '    ' : '  ');
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    const hasChanged = isStale || error === CHANGED;
    return (
      <div className="files-editor">
        <div className="files-typed" style={{ '--digits': String(lines.length).length } as React.CSSProperties}>
          <div className="files-lines" aria-hidden="true">{lines.map((said, i) => <div key={i} data-line={i + 1}>{Array.isArray(said) && said.length === 0 ? '\n' : said}</div>)}</div>
          <textarea ref={field} aria-label={`Text of ${nameOf(file.path)}`} value={text} spellCheck={false} autoCapitalize="off" autoCorrect="off" wrap="off" onChange={(e) => keepUnsaved(key, { text: e.target.value, at })} onKeyDown={onKey} />
        </div>
        <footer>
          <span role={hasChanged || error ? 'alert' : undefined}>{hasChanged ? CHANGED : error}</span>
          <Button size="sm" variant="ghost" onClick={() => { keepUnsaved(key, null); onEnd(); }}>Discard</Button>
          <Button size="sm" disabled={busy} onClick={() => void save(hasChanged)}>{hasChanged ? 'Save over it' : 'Save'}</Button>
        </footer>
      </div>
    );
  }

  function Body({ shown, file, isPreview, onOpen }: { shown: Shown; file: Opened; isPreview: boolean; onOpen(name: string): void }): ReactNode {
    if (shown.kind === 'picture') return <div className="files-picture"><img src={shown.data} alt={nameOf(file.path)} /></div>;
    if (shown.kind === 'pdf') return <div className="files-picture"><Pdf data={shown.data} /></div>;
    if (shown.kind === 'folder') return <ul className="files-list">{shown.names.map((name) => <li key={name}><button type="button" onClick={() => onOpen(name)}>{name.endsWith('/') ? <Folder size={14} /> : <File size={14} />}<span>{name.replace(/\/$/, '')}</span></button></li>)}</ul>;
    if (shown.kind === 'other') return <p className="files-note">This file cannot be shown here ({sizeOf(shown.size)}).</p>;
    if (isPreview && /\.html?$/i.test(file.path)) {
      // It is only looked at: nothing in it runs, and nothing is loaded from elsewhere.
      const rules = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:">';
      return <iframe className="files-page" title={`Preview of ${nameOf(file.path)}`} sandbox="" srcDoc={rules + shown.text} />;
    }
    if (isPreview) return <div className="files-text"><Markdown text={shown.text} /></div>;
    return (
      <>
        <Lines key={file.path} text={shown.text} language={languageOfFile(file.path)} line={file.line} nth={file.nth} />
        {shown.isCut && <p className="files-note">Only the beginning is shown: the file has {sizeOf(shown.size)}.</p>}
      </>
    );
  }

  function OneFile({ chat, file }: { chat: Chat; file: Opened }) {
    const { shown, error, again } = useFile(chat.folder, file.path);
    const mayPreview = shown?.kind === 'text' && /\.(?:md|markdown|mdx|html?)$/i.test(file.path);
    const [isSource, setSource] = useState(file.line !== undefined);
    // A line can only be shown in the source.
    useEffect(() => {
      if (file.line !== undefined) setSource(true);
    }, [file.nth, file.line]);
    const key = `${chat.id}\n${file.path}`;
    const isEdited = useDerived(() => key in unsaved.get(), [key]);
    const isPreview = mayPreview && !isSource && !isEdited;
    return (
      <section className="files" aria-label={file.path}>
        <header>
          <button type="button" className="code-button" aria-label="Overview of this chat" title="Overview of this chat" onClick={() => opened.set(null)}><ArrowLeft size={14} /></button>
          <span className="files-name" title={file.path}><bdi>{file.path}</bdi></span>
          {shown?.kind === 'text' && !shown.isCut && !isEdited && <button type="button" className="code-button" aria-label="Change the file" title="Change the file" onClick={() => keepUnsaved(key, { text: shown.text.replace(/\r\n/g, '\n'), at: shown.at })}><Pencil size={14} /></button>}
          {mayPreview && !isEdited && <button type="button" className="code-button" aria-label={isPreview ? 'Show the source' : 'Show the preview'} title={isPreview ? 'Show the source' : 'Show the preview'} onClick={() => setSource(isPreview)}>{isPreview ? <Code size={14} /> : <Eye size={14} />}</button>}
          {shown?.kind === 'text' && <CopyButton text={shown.text} label="Copy the file" size={14} />}
          <button type="button" className="code-button" aria-label="More" title="More" aria-haspopup="menu" onClick={(e) => { const { right, bottom } = e.currentTarget.getBoundingClientRect(); menu.set({ chat, file, x: right - 220, y: bottom + 4 }); }}><MoreHorizontal size={14} /></button>
        </header>
        <div className="files-body" data-quote>
          {error && <p className="files-note" role="status">{error}</p>}
          {shown?.kind === 'text' && isEdited ? <Editor chat={chat} file={file} shown={shown} onEnd={() => again()} /> : shown && <Body shown={shown} file={file} isPreview={isPreview} onOpen={(name) => open(chat, { path: `${file.path.replace(/\/$/, '')}/${name.replace(/\/$/, '')}` })} />}
        </div>
      </section>
    );
  }

  /** What a chat has made and done besides what was said in it. Other features add parts of their own. */
  function Overview({ chat }: { chat: Chat }) {
    const sections = useLive(v.read(ChatSection));
    return (
      <section className="files" aria-label="Overview">
        <div className="files-body files-overview">
          <All entries={sections} props={{ chat }} />
          <p className="files-note">Files that the agent changes, links it gives you and commands it leaves running are listed here.</p>
        </div>
      </section>
    );
  }
  v.add(ChatSection, ({ chat }) => {
    const all = useMemo(() => touched(chat), [chat]);
    if (all.length === 0) return null;
    return (
      <section aria-label="Changed files">
        <h4 className="files-title">Changed files</h4>
        <ul className="files-list">
          {all.map((path) => (
            <li key={path}>
              <button type="button" title={path} onClick={() => open(chat, { path })} onContextMenu={(e) => { e.preventDefault(); menu.set({ chat, file: { path }, x: e.clientX, y: e.clientY }); }}>
                <FileText size={14} /><span>{nameOf(path)}</span><small><bdi>{path.slice(0, -nameOf(path).length).replace(/\/$/, '')}</bdi></small>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  }, { name: 'changed' });
  v.add(ChatSection, ({ chat }) => {
    const all = useMemo(() => linksIn(chat), [chat]);
    if (all.length === 0) return null;
    return (
      <section aria-label="Links">
        <h4 className="files-title">Links</h4>
        <ul className="files-list">
          {all.map(({ url, title }) => <li key={url}><a href={url} title={url} target="_blank" rel="noreferrer noopener"><Link size={14} /><span>{title}</span>{title !== shortOf(url) && <small>{shortOf(url)}</small>}</a></li>)}
        </ul>
      </section>
    );
  }, { name: 'links', order: 10 });

  function View() {
    const id = useLive(v.app.chat);
    return id ? <OfChat key={id} id={id} /> : <section className="files"><div className="files-body"><p className="files-note">Open a chat to see what it has made.</p></div></section>;
  }
  function OfChat({ id }: { id: string }) {
    const chat = useLive(useMemo(() => v.chats.live(id), [id]));
    const file = useLive(opened);
    if (!chat.id) return null;
    return file?.chat === id ? <OneFile key={file.path} chat={chat} file={file} /> : <Overview chat={chat} />;
  }

  v.add(Panel, { title: 'Overview', icon: FileText, fills: true, render: View }, { name: 'panel', order: 2 });
  v.add(FileLinks, { fileOf, known, open, menu: (chat, file, { x, y }) => menu.set({ chat, file, x, y }) });
  v.add(OverWindow, () => <><FileMenu /><Problem /></>);
});
