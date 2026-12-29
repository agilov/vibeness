import { Badge } from '@vibeness/ui';
import { useEffect, useState } from 'react';
import type { WindowApi } from '@vibeness/sdk/window/internal';
import type { Review } from './types.ts';

/** `version` changes when the files may have. */
export function ChangedFile({ v, task, file, version }: { v: WindowApi; task: string; file: Review['files'][number]; version: string }) {
  const [open, setOpen] = useState(false);
  const [diff, setDiff] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    let late = false;
    void v.call<string>('diff', { id: task, file: file.path }).then(
      (text) => late || setDiff(text),
      (e) => late || setDiff(e instanceof Error ? e.message : String(e)),
    );
    return () => void (late = true);
  }, [v, open, task, file.path, version]);
  return (
    <li>
      <button type="button" className="task-file" aria-expanded={open} disabled={file.binary} onClick={() => setOpen(!open)}>
        <span className="task-file-path" title={file.path}>{file.path}</span>
        {file.outside && <Badge variant="warning">outside its scope</Badge>}
        <span className="task-file-count">{file.binary ? 'binary' : <><ins>+{file.added}</ins> <del>−{file.removed}</del></>}</span>
      </button>
      {open && diff !== null && <Diff text={diff} />}
    </li>
  );
}

const MAX_LINES = 1_000;

function Diff({ text }: { text: string }) {
  // Without the header of git: the path is right above.
  const start = text.indexOf('\n@@');
  const lines = (start === -1 ? text : text.slice(start + 1)).trimEnd().split('\n');
  return (
    <pre className="task-diff">
      {lines.slice(0, MAX_LINES).map((line, i) => (
        <span key={i} data-kind={line.startsWith('@@') ? 'place' : line[0] === '+' ? 'add' : line[0] === '-' ? 'remove' : undefined}>{line || ' '}</span>
      ))}
      {lines.length > MAX_LINES && <span data-kind="place">{lines.length - MAX_LINES} more lines are not shown</span>}
    </pre>
  );
}
