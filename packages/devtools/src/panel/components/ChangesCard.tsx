import { ChevronRight, Redo2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import type { TurnChanges } from '../../core/types';
import { apiFetch, apiUrl } from '../api';

interface ChangesCardProps {
  threadId: string | null;
  messageId: string;
  changes: TurnChanges;
}

const MAX_LINES = 600;

/** What the project looks like after an answer, compared with before it, and the way back. */
export function ChangesCard({ threadId, messageId, changes }: ChangesCardProps) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { files, undone } = changes;
  const sum = (key: 'added' | 'removed') => files.reduce((n, f) => n + f[key], 0);

  const toggle = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch('/changes/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ threadId, messageId }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) setError(data.error ?? 'That did not work');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="dt-changes" data-undone={undone}>
      <div className="dt-changes-head">
        <button
          type="button"
          className="dt-changes-toggle"
          aria-expanded={open}
          title="Everything that changed in the project during this answer"
          onClick={() => setOpen(!open)}
        >
          <ChevronRight size={12} aria-hidden="true" />
          <span>
            {files.length === 1 ? files[0].path.split('/').pop() : `${files.length} files`} {undone ? 'undone' : 'changed'}
          </span>
          <Count added={sum('added')} removed={sum('removed')} />
        </button>
        <button type="button" className="dt-changes-undo" disabled={busy} onClick={() => void toggle()}>
          {undone ? <Redo2 size={12} /> : <Undo2 size={12} />}
          <span>{undone ? 'Redo' : 'Undo'}</span>
        </button>
      </div>
      {error && (
        <p className="dt-changes-error" role="alert">
          {error}
        </p>
      )}
      {open && (
        <ul>
          {files.map((file) => (
            <FileRow key={file.path} threadId={threadId} messageId={messageId} file={file} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Count({ added, removed }: { added: number; removed: number }) {
  return (
    <span className="dt-changes-count">
      <ins>+{added}</ins> <del>−{removed}</del>
    </span>
  );
}

function FileRow({ threadId, messageId, file }: { threadId: string | null; messageId: string; file: TurnChanges['files'][number] }) {
  const [diff, setDiff] = useState<string[] | null>(null);
  const show = async () => {
    if (diff) return setDiff(null);
    const res = await fetch(apiUrl('/changes/diff', { threadId: threadId ?? undefined, messageId, file: file.path }));
    const data = (await res.json()) as { diff?: string; error?: string };
    const text = data.diff ?? data.error ?? '';
    const start = text.indexOf('\n@@');
    setDiff((start === -1 ? text : text.slice(start + 1)).split('\n'));
  };
  return (
    <li>
      <button type="button" className="dt-changes-file" aria-expanded={diff !== null} disabled={file.binary} title={file.path} onClick={() => void show()}>
        <span>{file.path}</span>
        {file.binary ? <span className="dt-changes-count">binary</span> : <Count added={file.added} removed={file.removed} />}
      </button>
      {diff && (
        <pre className="dt-changes-diff">
          {diff.slice(0, MAX_LINES).map((line, i) => (
            <span key={i} data-kind={line.startsWith('@@') ? 'place' : line[0] === '+' ? 'add' : line[0] === '-' ? 'remove' : undefined}>
              {line || ' '}
            </span>
          ))}
          {diff.length > MAX_LINES && <span data-kind="place">{diff.length - MAX_LINES} more lines</span>}
        </pre>
      )}
    </li>
  );
}
