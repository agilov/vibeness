import { Button } from '@vibeness/ui';
import { Check as Passed, CircleDashed, GitMerge, GitPullRequest, GitPullRequestClosed, GitPullRequestDraft, Minus, X } from 'lucide-react';
import { useEffect } from 'react';
import { cell, ChatSection, feature, TitleAction, useLive, type Chat } from '@vibeness/sdk/window/internal';
import { together, type Check, type CheckState, type Pull } from './pull.ts';
import './pull.css';

const RUNNING_MS = 20_000;
const RESTING_MS = 120_000;
const SIGN = { open: GitPullRequest, draft: GitPullRequestDraft, merged: GitMerge, closed: GitPullRequestClosed };
const OF_CHECK: Record<CheckState, typeof Passed> = { passed: Passed, failed: X, running: CircleDashed, skipped: Minus };
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** In a few words, the most urgent first. */
function inWords({ state, checks, review, hasConflicts }: Pull): string {
  if (state === 'merged' || state === 'closed') return state === 'merged' ? 'Merged' : 'Closed';
  const failed = checks.filter((c) => c.state === 'failed').length;
  const running = checks.filter((c) => c.state === 'running').length;
  return [
    hasConflicts && 'has conflicts', failed > 0 && `${count(failed, 'check')} failed`, running > 0 && `${count(running, 'check')} running`, failed + running === 0 && checks.length > 0 && 'checks passed',
    review === 'changes' && 'changes requested', review === 'approved' && 'approved', state === 'draft' && 'draft',
  ].filter(Boolean).join(', ') || 'Open';
}

export default feature((v) => {
  const known = cell<Record<string, Pull | null>>({});
  const isShown = (chat: string) => v.app.panes.all.get().some((p) => p.chat.get() === chat);
  /** One question at a time, as GitHub may take long to answer, and a browser has only a few connections. */
  let going = false;
  const next = new Set<string>();
  const look = async (chat: string) => {
    if (going) return void next.add(chat);
    going = true;
    await v.call<Pull | null>('look', { chat }).then((pull) => {
      if (isShown(chat)) known.set({ ...Object.fromEntries(Object.entries(known.get()).filter(([id]) => isShown(id))), [chat]: pull });
    }, () => {});
    going = false;
    const waits = [...next].find(isShown);
    if (waits === undefined) return next.clear();
    next.delete(waits);
    void look(waits);
  };

  /** Asks when the chat is opened, after each answer, and more often as long as checks run. */
  function useWatch(chat: Chat): Pull | null {
    const pull = useLive(known)[chat.id] ?? null;
    const works = Boolean(chat.run?.working);
    const isRunning = pull !== null && together(pull.checks) === 'running';
    useEffect(() => {
      if (!works) void look(chat.id);
      if (!pull || pull.state === 'merged' || pull.state === 'closed') return;
      const timer = setInterval(() => document.hidden || void look(chat.id), isRunning ? RUNNING_MS : RESTING_MS);
      return () => clearInterval(timer);
    }, [chat.id, works, isRunning, pull?.state]);
    return pull;
  }

  function Short({ chat }: { chat: Chat }) {
    const pull = useWatch(chat);
    if (!pull) return null;
    const Sign = SIGN[pull.state];
    const isOpen = pull.state === 'open' || pull.state === 'draft';
    return (
      <a className="pull-short" href={pull.url} target="_blank" rel="noreferrer noopener" title={`${pull.title}\n${inWords(pull)}`} aria-label={`Pull request ${pull.number}: ${inWords(pull)}`}>
        <Sign size={13} /><span>#{pull.number}</span>{isOpen && <i data-state={pull.hasConflicts ? 'failed' : (together(pull.checks) ?? undefined)} />}
      </a>
    );
  }

  /** It waits in the message, so that the user can say more. */
  const askToFix = (pull: Pull, failed: Check[]) => {
    const what = [failed.length > 0 && `these checks of the pull request ${pull.url} have failed:\n${failed.map((c) => `- ${c.name}${c.url ? ` (${c.url})` : ''}`).join('\n')}`, pull.hasConflicts && `the pull request ${pull.url} has conflicts with its base branch`].filter(Boolean).join('\n\nAlso, ');
    const now = v.app.draft.get();
    v.app.draft.set({ ...now, text: `${now.text.trim() ? `${now.text.trimEnd()}\n\n` : ''}${what[0]!.toUpperCase()}${what.slice(1)}\n\nFind out why, and fix it.` });
  };

  function Section({ chat }: { chat: Chat }) {
    const pull = useLive(known)[chat.id] ?? null;
    if (!pull) return null;
    const Sign = SIGN[pull.state];
    const isOpen = pull.state === 'open' || pull.state === 'draft';
    const order: CheckState[] = ['failed', 'running', 'passed', 'skipped'];
    const checks = pull.checks.toSorted((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
    const failed = checks.filter((c) => c.state === 'failed');
    return (
      <section className="pull" aria-label="Pull request">
        <h4>Pull request</h4>
        <a href={pull.url} target="_blank" rel="noreferrer noopener"><Sign size={14} /><span>{pull.title}</span><small>#{pull.number}</small></a>
        <p>{inWords(pull)}<code><ins>+{pull.added}</ins> <del>−{pull.removed}</del></code></p>
        {isOpen && checks.length > 0 && (
          <ul aria-label="Checks">
            {checks.map((c) => {
              const Of = OF_CHECK[c.state];
              const line = <><Of size={13} aria-label={c.state} /><span>{c.name}</span></>;
              return <li key={c.name} data-state={c.state}>{c.url ? <a href={c.url} target="_blank" rel="noreferrer noopener">{line}</a> : <div>{line}</div>}</li>;
            })}
          </ul>
        )}
        {isOpen && (failed.length > 0 || pull.hasConflicts) && <Button size="sm" variant="outline" onClick={() => askToFix(pull, failed)}>Ask the agent to fix it</Button>}
      </section>
    );
  }

  v.add(TitleAction, Short, { order: 20 });
  v.add(ChatSection, Section, { order: -5 });
});
