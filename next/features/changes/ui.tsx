import { ChevronRight, Redo2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { cell, feature, useLive, type Chat, type Message, type Readable } from '@vibeness/sdk/window';
import { MessageFooter } from '@features/feed';
import type { Changes, Shown } from './types.ts';
import './changes.css';

const MOST_LINES = 600;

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

  function File({ chat, answer, file }: { chat: string; answer: string; file: Changes['files'][number] }) {
    const [diff, setDiff] = useState<string[] | null>(null);
    const show = async () => {
      if (diff) return setDiff(null);
      const text = await v.call<string>('diff', { chat, answer, file: file.path }).catch((e: Error) => e.message);
      // Without the header of git: the name is right above.
      const start = text.indexOf('\n@@');
      setDiff((start === -1 ? text : text.slice(start + 1)).split('\n'));
    };
    return (
      <li>
        <button type="button" aria-expanded={diff !== null} disabled={file.binary} title={file.path} onClick={() => void show()}>
          <span>{file.path}</span>{file.binary ? <span className="chg-count">binary</span> : <Count {...file} />}
        </button>
        {diff && (
          <pre>
            {diff.slice(0, MOST_LINES).map((line, i) => <span key={i} data-kind={line.startsWith('@@') ? 'place' : line[0] === '+' ? 'add' : line[0] === '-' ? 'remove' : undefined}>{line || ' '}</span>)}
            {diff.length > MOST_LINES && <span data-kind="place">{diff.length - MOST_LINES} more lines</span>}
          </pre>
        )}
      </li>
    );
  }

  function Card({ chat, message }: { chat: Chat; message: Message }) {
    const changes = useLive(changesOf(chat.id))[message.id];
    const client = useLive(v.base.client);
    const [isOpen, setOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    if (!changes) return null;
    const { files, undone } = changes;
    const sum = (key: 'added' | 'removed') => files.reduce((n, f) => n + f[key], 0);
    const mayUndo = client.kind === 'owner' || client.answers || chat.from !== null;
    const toggle = () => {
      setBusy(true);
      setError(null);
      void v.call('toggle', { chat: chat.id, answer: message.id }).catch((e: Error) => setError(e.message)).finally(() => setBusy(false));
    };
    return (
      <section className="chg" data-undone={undone} aria-label="Changes of this answer">
        <header>
          <button type="button" aria-expanded={isOpen} title="Everything that changed in the project during this answer" onClick={() => setOpen(!isOpen)}>
            <ChevronRight size={12} /><span>{files.length === 1 ? files[0]!.path.split('/').at(-1) : `${files.length} files`} {undone ? 'undone' : 'changed'}</span><Count added={sum('added')} removed={sum('removed')} />
          </button>
          {mayUndo && <button type="button" className="chg-undo" disabled={busy} onClick={toggle}>{undone ? <Redo2 size={12} /> : <Undo2 size={12} />} {undone ? 'Redo' : 'Undo'}</button>}
        </header>
        {error && <p role="alert">{error}</p>}
        {isOpen && <ul>{files.map((file) => <File key={file.path} chat={chat.id} answer={message.id} file={file} />)}</ul>}
      </section>
    );
  }
  v.add(MessageFooter, ({ chat, message }) => (message.role === 'agent' && message.doneAt !== undefined ? <Card chat={chat} message={message} /> : null));
});
