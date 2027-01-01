import { ChevronRight, Plus, Redo2, Undo2 } from 'lucide-react';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { Code, languageOfFile } from '@vibeness/markdown';
import { cell, derived, feature, FilesGoBack, MessageFooter, useLive, withChip, type Chat, type Message, type Readable } from '@vibeness/sdk/window/internal';
import type { Shown, ShownFile } from './types.ts';
import './changes.css';

const MOST_LINES = 600;
const NOTHING: Shown[string] = { files: [], undone: [], ran: false };

export default feature((v) => {
  /** Every message asks, and one of them follows for the chat. */
  const chats = new Map<string, Readable<Shown>>();
  const changesOf = (chat: string): Readable<Shown> => {
    let found = chats.get(chat);
    if (found) return found;
    const all = cell<Shown>({});
    let lookers = 0;
    let end = () => {};
    found = {
      ...all,
      subscribe: (listener) => {
        const stop = all.subscribe(listener);
        if (++lookers === 1) end = v.follow<Shown>('of', () => ({ chat }), (now) => all.set(now));
        return () => {
          stop();
          if (--lookers === 0) end();
        };
      },
    };
    chats.set(chat, found);
    return found;
  };

  const Count = ({ added, removed }: { added: number; removed: number }) => <span className="chg-count"><ins>+{added}</ins> <del>−{removed}</del></span>;
  const nameOf = (file: string) => file.split('/').at(-1)!;
  const sum = (files: ShownFile[]) => ({ added: files.reduce((n, f) => n + f.added, 0), removed: files.reduce((n, f) => n + f.removed, 0) });

  /** With the number of each line: in the new text, or in the old one for a line that is gone. */
  function numbered(diff: string[]): Array<{ text: string; kind?: 'add' | 'remove' | 'place'; line?: number }> {
    let [before, after] = [0, 0];
    return diff.map((text) => {
      const place = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(text);
      if (place) [before, after] = [Number(place[1]), Number(place[2])];
      if (text.startsWith('@@') || text.startsWith('\\') || after + before === 0) return { text, kind: 'place' };
      if (text[0] === '+') return { text: text.slice(1), kind: 'add', line: after++ };
      if (text[0] === '-') return { text: text.slice(1), kind: 'remove', line: before++ };
      before++;
      return { text: text.slice(1), line: after++ };
    });
  }

  /** A line can be remarked on. The remarks gather in the message, and go to the agent together. */
  function Diff({ chat, path, diff }: { chat: string; path: string; diff: string[] }) {
    const lines = useMemo(() => numbered(diff.slice(0, MOST_LINES)), [diff]);
    const [at, setAt] = useState<number | null>(null);
    const [said, setSaid] = useState<Record<number, string>>({});
    const language = languageOfFile(path);
    const remark = (i: number, text: string) => {
      setAt(null);
      if (!text.trim()) return;
      const { line, kind, text: code } = lines[i]!;
      const own = v.app.draftOf(chat);
      own.set(withChip(own.get(), { kind: 'note', name: `${nameOf(path)}:${line}`, text: `A comment of the user on ${path}, line ${line}${kind === 'remove' ? ' of the version before (this line was removed)' : ''}:\n> ${code}\n\n${text.trim()}` }));
      setSaid({ ...said, [i]: text.trim() });
    };
    return (
      <div className="chg-diff" data-quote>
        {lines.map(({ text, kind, line }, i) => (
          <Fragment key={i}>
            <div className="chg-line" data-kind={kind}>
              {line !== undefined && <button type="button" aria-label={`Comment on line ${line}`} title="Comment on this line" onClick={() => setAt(at === i ? null : i)}><span>{line}</span><Plus size={11} /></button>}
              <code>{kind === 'place' ? text : text ? <Code text={text} language={language} /> : ' '}</code>
            </div>
            {said[i] && at !== i && <p className="chg-said" title="It is in your message">{said[i]}</p>}
            {at === i && (
              <textarea
                autoFocus rows={2} className="chg-remark" aria-label={`Comment on line ${line}`} placeholder="Comment, then Enter"
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Escape') setAt(null);
                  else if (e.key === 'Enter' && !e.shiftKey) remark(i, e.currentTarget.value);
                  else return;
                  e.preventDefault();
                  e.stopPropagation();
                }}
              />
            )}
          </Fragment>
        ))}
        {diff.length > MOST_LINES && <div className="chg-line" data-kind="place"><code>{diff.length - MOST_LINES} more lines</code></div>}
      </div>
    );
  }

  interface FileProps {
    chat: string;
    answer: string;
    file: ShownFile;
    /** Whether it is taken back with the others. Null where there is no choice. */
    chosen: boolean | null;
    onChoose(chosen: boolean): void;
  }
  function File({ chat, answer, file, chosen, onChoose }: FileProps) {
    const [diff, setDiff] = useState<string[] | null>(null);
    const show = async () => {
      if (diff) return setDiff(null);
      setDiff((await v.call<string>('diff', { chat, answer, file: file.path }).catch((e: Error) => e.message)).split('\n'));
    };
    const isClosed = file.binary || file.stays !== undefined;
    return (
      <li>
        <div className="chg-file">
          {chosen !== null && <input type="checkbox" checked={chosen} disabled={file.stays !== undefined} aria-label={`Take ${file.path} back, too`} onChange={(e) => onChoose(e.target.checked)} />}
          <button type="button" aria-expanded={diff !== null} disabled={isClosed} title={file.path} onClick={() => void show()}>
            <span>{file.path}</span>{file.stays ? <span className="chg-count">{file.stays === 'link' ? 'link, stays' : 'too large, stays'}</span> : file.binary ? <span className="chg-count">binary</span> : <Count {...file} />}
          </button>
        </div>
        {diff && <Diff chat={chat} path={file.path} diff={diff} />}
      </li>
    );
  }

  function Card({ chat, message }: { chat: Chat; message: Message }) {
    const changes = useLive(changesOf(chat.id))[message.id];
    const client = useLive(v.client);
    const [isOpen, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    /** Undo was pressed, and there is nothing that it could mean. */
    const [isAsked, setAsked] = useState(false);
    const [also, setAlso] = useState<ReadonlySet<string>>(new Set());
    const at = useRef<HTMLElement>(null);
    const { files, undone, ran } = changes ?? NOTHING;
    const isToChoose = files.length > 0 && isAsked && also.size === 0;
    // At the end of a chat it would be below what is to be seen.
    useEffect(() => {
      if (error || isOpen) at.current?.scrollIntoView({ block: at.current.offsetHeight > window.innerHeight / 2 ? 'start' : 'nearest' });
    }, [error, isOpen]);
    if (!changes) return null;
    const own = files.filter((f) => f.named);
    const others = files.filter((f) => !f.named);
    const isUndone = undone.length > 0;
    const told = isUndone ? files.filter((f) => undone.includes(f.path)) : own.length > 0 ? own : others;
    const rest = files.length - told.length;
    const free = others.filter((f) => !f.stays);
    const mayUndo = (client.kind === 'owner' || client.answers || chat.from !== null) && files.some((f) => !f.stays);
    const choose = (paths: string[], chosen: boolean) => {
      setError(null);
      setAlso(new Set(chosen ? [...also, ...paths] : [...also].filter((p) => !paths.includes(p))));
    };
    const toggle = () => {
      if (!isUndone && !own.some((f) => !f.stays) && also.size === 0) {
        setOpen(true);
        return setAsked(true);
      }
      setBusy(true);
      setError(null);
      void v.call('toggle', { chat: chat.id, answer: message.id, also: [...also] }).catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
    };
    const row = (file: ShownFile) => <File key={file.path} chat={chat.id} answer={message.id} file={file} chosen={file.named || isUndone || !mayUndo ? null : also.has(file.path)} onChoose={(chosen) => choose([file.path], chosen)} />;
    return (
      <section ref={at} className="chg" data-undone={isUndone} aria-label="Changes of this answer">
        <header>
          <button type="button" aria-expanded={isOpen} title="What changed in the project during this answer" onClick={() => setOpen(!isOpen)}>
            <ChevronRight size={12} />
            <span>{told.length === 1 ? nameOf(told[0]!.path) : `${told.length} files`} {isUndone ? 'undone' : own.length > 0 ? 'changed' : 'changed meanwhile'}</span>
            <Count {...sum(told)} />
            {rest > 0 && <small>{isUndone ? `${rest} not` : `${rest} more meanwhile`}</small>}
          </button>
          {mayUndo && <button type="button" className="chg-undo" disabled={busy} onClick={toggle}>{isUndone ? <Redo2 size={12} /> : <Undo2 size={12} />} {isUndone ? 'Redo' : 'Undo'}</button>}
        </header>
        {error && <p role="alert">{error}</p>}
        {isOpen && (
          <>
            {own.length > 0 && <ul>{own.map(row)}</ul>}
            {others.length > 0 && (
              <div className="chg-others" role="group" aria-label="Changed meanwhile">
                <p>
                  <span><b>Changed meanwhile.</b> No edit of the agent names {others.length === 1 ? 'this file' : 'these files'}. {ran ? `One of its commands may have changed ${others.length === 1 ? 'it' : 'them'}, or you, or another chat.` : `You may have changed ${others.length === 1 ? 'it' : 'them'}, or another chat.`}{mayUndo && !isUndone && free.length > 0 && (isToChoose ? <b> Tick what to take back.</b> : ' Undo leaves out what is not ticked.')}</span>
                  {mayUndo && !isUndone && free.length > 1 && <button type="button" onClick={() => choose(free.map((f) => f.path), !free.every((f) => also.has(f.path)))}>{free.every((f) => also.has(f.path)) ? 'None' : 'All'}</button>}
                </p>
                <ul>{others.map(row)}</ul>
              </div>
            )}
          </>
        )}
      </section>
    );
  }
  const goesBack = new Map<string, ReturnType<typeof filesOf>>();
  const filesOf = (chat: string) => derived(() => Object.fromEntries(Object.entries(changesOf(chat).get()).map(([answer, { files, undone, back = [] }]) => {
    const free = files.filter((f) => !f.stays && !undone.includes(f.path));
    const pathsOf = (named: boolean) => free.filter((f) => f.named === named).map((f) => f.path);
    return [answer, { own: pathsOf(true), others: pathsOf(false), back }];
  })));
  v.add(FilesGoBack, {
    of: (chat) => goesBack.get(chat) ?? goesBack.set(chat, filesOf(chat)).get(chat)!,
    back: (chat, message, others) => v.call('back', { chat, message, others }),
    forth: (chat) => v.call('forth', { chat }),
  });
  v.add(MessageFooter, ({ chat, message }) => (message.role === 'agent' && message.doneAt !== undefined ? <Card chat={chat} message={message} /> : null));
});
