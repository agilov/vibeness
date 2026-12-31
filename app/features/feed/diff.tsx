import { Code, languageOfFile } from '@vibeness/markdown';
import { useMemo } from 'react';
import { changeOf, type Line } from '@vibeness/sdk/window/internal';

/** The lines of a change, in the colours of their language. */
export function DiffLines({ lines, path }: { lines: Line[]; path: string }) {
  const language = languageOfFile(path);
  return <pre className="feed-diff">{lines.map(({ kind, text }, i) => <span key={i} data-kind={kind}>{kind === 'place' ? text : text ? <Code text={text} language={language} /> : ' '}</span>)}</pre>;
}

export function DiffOf({ path, before, after }: { path: string; before?: string; after?: string }) {
  const lines = useMemo(() => changeOf({ before, after }), [before, after]);
  return <DiffLines lines={lines} path={path} />;
}
