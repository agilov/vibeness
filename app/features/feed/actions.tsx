import { CopyButton } from '@vibeness/markdown';
import { GitFork, Pencil } from 'lucide-react';
import { useEffect, useState } from 'react';
import { wordsOf, type Message } from '@vibeness/sdk/window/internal';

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
  onEdit: ((message: Message) => Promise<unknown>) | null;
}

/** What can be done with a message, right below it. */
export function MessageActions({ message, onFork, onEdit }: ActionsProps) {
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
      {isOwn && onEdit && <button type="button" className="code-button" disabled={busy} aria-label="Go back to here and change it" title="Go back to here and change it" onClick={() => attempt(onEdit)}><Pencil size={13} /></button>}
      {!isOwn && onFork && <button type="button" className="code-button" disabled={busy} aria-label="Fork from here" title="Fork from here" onClick={() => attempt(onFork)}><GitFork size={13} /></button>}
      <Time at={message.doneAt ?? message.at} />
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
