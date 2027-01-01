import { CopyButton } from '@vibeness/markdown';
import { GitFork, Pencil } from 'lucide-react';
import { useEffect, useState } from 'react';
import { keepInView, usePopover, wordsOf, type Message } from '@vibeness/sdk/window/internal';

const isSameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
function Time({ at }: { at: number }) {
  const date = new Date(at);
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const says = isSameDay(date, new Date()) ? time : `${date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time}`;
  // Drawn by the styles, so it is not in the way of whoever selects and copies what was said.
  return <time dateTime={date.toISOString()} aria-label={says} data-says={says} title={date.toLocaleString(undefined, { dateStyle: 'full', timeStyle: 'medium' })} />;
}

export interface ActionsProps {
  message: Message;
  /** Null where it cannot be done. */
  onFork: ((message: Message) => Promise<unknown>) | null;
  onEdit: ((message: Message, files?: WhichFiles) => Promise<unknown>) | null;
  /** What the answers after a message have changed in files and could go back with it. */
  filesAfter(message: Message): { own: string[]; others: string[] };
}
/** Those that the agent has edited, or whatever has changed in the meantime, too. */
export type WhichFiles = 'own' | 'all';

const filesIn = (n: number) => (n === 1 ? '1 file' : `${n} files`);
/** Where there is nothing to choose, one click does it. */
function GoBack({ message, busy, filesAfter, onEdit }: { message: Message; busy: boolean; filesAfter: ActionsProps['filesAfter']; onEdit(files?: WhichFiles): void }) {
  const { ref, isOpen, setOpen, close } = usePopover();
  const [{ own, others }, setFiles] = useState<ReturnType<ActionsProps['filesAfter']>>({ own: [], others: [] });
  const label = 'Go back to here and change it';
  const open = () => {
    const files = filesAfter(message);
    if (files.own.length + files.others.length === 0) return onEdit();
    setFiles(files);
    setOpen(!isOpen);
  };
  const item = (title: string, about: string, files?: WhichFiles) => (
    <button type="button" role="menuitem" className="vx-menu-item" title={about} onClick={() => { close(); onEdit(files); }}><span className="vx-menu-title">{title}</span></button>
  );
  return (
    <div className="vx-menu feed-menu feed-go-back" ref={ref}>
      <button type="button" className="code-button" disabled={busy} aria-label={label} title={label} aria-expanded={isOpen || undefined} onClick={open}><Pencil size={13} /></button>
      {isOpen && (
        <div ref={keepInView} className="vx-menu-list" role="menu" aria-label={label}>
          {own.length > 0 && item(`Chat and ${filesIn(own.length)}`, own.join('\n'), 'own')}
          {others.length > 0 && item(own.length > 0 ? `… and ${others.length} changed meanwhile` : `Chat and ${filesIn(others.length)} changed meanwhile`, `No edit of the agent names these. You may have changed them, or another chat:\n${others.join('\n')}`, 'all')}
          {item('Only the chat', 'Files stay as they are')}
        </div>
      )}
    </div>
  );
}

/** What can be done with a message, right below it. */
export function MessageActions({ message, onFork, onEdit, filesAfter }: ActionsProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => setError(null), 8_000);
    return () => clearTimeout(timer);
  }, [error]);
  const isOwn = message.role === 'user';
  const text = () => (isOwn ? wordsOf(message) : message.parts.flatMap((p) => (p.type === 'text' && p.text.trim() ? [p.text.trim()] : [])).join('\n\n'));
  const attempt = (work: (message: Message) => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    void work(message).catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
  };
  return (
    <div className="feed-actions" data-own={isOwn} role="group" aria-label={isOwn ? 'Your message' : 'This answer'}>
      {text() !== '' && <CopyButton text={text} label={isOwn ? 'Copy the message' : 'Copy the answer'} />}
      {isOwn && onEdit && <GoBack message={message} busy={busy} filesAfter={filesAfter} onEdit={(files) => attempt((m) => onEdit(m, files))} />}
      {!isOwn && onFork && <button type="button" className="code-button" disabled={busy} aria-label="Fork from here" title="Fork from here" onClick={() => attempt(onFork)}><GitFork size={13} /></button>}
      <Time at={message.doneAt ?? message.at} />
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
