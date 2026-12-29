import { GitBranch, GitCommitHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge, Button, cn } from '@vibeness/ui';
import { cell, Command, ComposerFooter, derived, feature, Panel, useLive } from '@vibeness/sdk/window';
import type { Changed, Status, Target } from './git.ts';
import './look.css';

const PANEL = 'octocat--git-status.panel';
const TONE = { new: 'success', added: 'success', changed: 'default', moved: 'default', deleted: 'danger', conflict: 'warning' } as const;

export default feature((v) => {
  const status = cell<Status | null>(null);
  // As text, so that it is another value only when it says something else.
  const target = derived(() => {
    const chat = v.chats.list.get().find((c) => c.id === v.app.chat.get());
    return JSON.stringify({ chat: chat?.id ?? null, folder: chat?.folder ?? v.app.folder.get() } satisfies Target);
  });
  let stop = () => {};
  const follow = () => {
    stop();
    status.set(null);
    stop = v.follow<Status>('status', () => JSON.parse(target.get()), (now) => status.set(now));
  };
  v.onStop(target.subscribe(follow));
  v.onStop(() => stop());
  follow();

  const commit = async () => {
    const { chat, folder }: Target = JSON.parse(target.get());
    const id = chat ?? (await v.chats.create({ folder, title: 'Commit' }));
    await v.chats.send(id, String(v.settings.get().ask));
    v.app.chat.set(id);
  };
  const toggle = () => v.app.panel.set(v.app.panel.get() === PANEL ? null : PANEL);

  function File({ file, folder }: { file: Changed; folder: string }) {
    const [diff, setDiff] = useState<string | null>(null);
    const cut = file.path.replace(/\/$/, '').lastIndexOf('/') + 1;
    const open = () => (diff === null ? void v.call<string>('diff', { folder, path: file.path, isNew: file.what === 'new' }).then(setDiff, (error) => setDiff(String(error))) : setDiff(null));
    // It may be another one by now.
    useEffect(() => setDiff(null), [file.path, file.what]);
    return (
      <li>
        <button type="button" className="ogs-file" aria-expanded={diff !== null} title={file.path} onClick={open}>
          <span className="ogs-path"><b>{file.path.slice(cut)}</b> {file.path.slice(0, cut)}</span>
          {file.staged && <Badge variant="accent">staged</Badge>}
          <Badge variant={TONE[file.what]}>{file.what}</Badge>
        </button>
        {diff !== null && (
          <pre className="ogs-diff">{diff.split('\n').filter((line) => !/^(diff|index|---|\+\+\+|new file)/.test(line)).map((line, i) => <span key={i} className={cn(line.startsWith('+') && 'ogs-plus', line.startsWith('-') && 'ogs-minus')}>{line}{'\n'}</span>)}</pre>
        )}
      </li>
    );
  }

  function Content() {
    const now = useLive(status);
    const chatId = useLive(v.app.chat);
    const works = useLive(v.chats.list).find((c) => c.id === chatId)?.status === 'working';
    const [problem, setProblem] = useState<string | null>(null);
    if (!now) return <p className="ogs-muted" role="status">Looking…</p>;
    if (now.problem) return <p className="ogs-muted">{now.problem}</p>;
    return (
      <div className="ogs">
        <header>
          <GitBranch size={14} /> <b>{now.branch}</b>
          {now.ahead > 0 && <span title="Commits to push">↑{now.ahead}</span>}
          {now.behind > 0 && <span title="Commits to pull">↓{now.behind}</span>}
        </header>
        {now.files.length === 0 ? <p className="ogs-muted">Nothing has changed.</p> : <ul aria-label="Changed files">{now.files.map((f) => <File key={f.path} file={f} folder={now.folder} />)}</ul>}
        {now.files.length > 0 && <Button size="sm" variant="primary" disabled={works} onClick={() => { setProblem(null); commit().catch((error) => setProblem(String(error))); }}><GitCommitHorizontal size={14} /> Ask the agent to commit</Button>}
        {problem && <p role="alert">{problem}</p>}
      </div>
    );
  }

  v.add(Panel, { title: 'Git status', icon: GitBranch, count: () => status.get()?.files.length ?? 0, render: Content }, { name: 'panel' });
  v.add(Command, { title: 'Show or hide the git status', run: toggle }, { name: 'toggle' });
  v.add(ComposerFooter, () => {
    const now = useLive(status);
    if (!now || now.problem) return null;
    const { length } = now.files;
    return (
      <button type="button" className="ogs-sign" aria-label={`Git: ${now.branch}, ${length} changed`} title={`${now.branch}, ${length} changed`} onClick={toggle}>
        <GitBranch size={12} /> <span>{now.branch}</span>{length > 0 && <b>{length}</b>}
      </button>
    );
  });
});
