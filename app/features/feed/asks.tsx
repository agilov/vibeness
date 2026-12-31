import { Markdown } from '@vibeness/markdown';
import { ShieldAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { DiffLines } from './diff.tsx';
import { askedOf, type Ask, type Asked, type Chat, type PlanToReview } from '@vibeness/sdk/window/internal';

/** A longer text is cut by the core. */
const MOST = 20_000;

/** Markdown does not show everything that is written in it: where links lead, and notes. */
const HIDES = /^\s*\[[^\]]+\]:|<!--|\]\(|\]\[/m;

function AskedView({ asked }: { asked: Asked }) {
  if (asked.type === 'about') return <p>{asked.text}</p>;
  if (asked.type === 'plan' && !HIDES.test(asked.text)) return <div className="feed-ask-plan"><Markdown text={asked.text} /></div>;
  if (asked.type !== 'change') return <pre className="dt-perm-pre"><code>{asked.text}</code></pre>;
  const count = (kind: string) => asked.lines.filter((l) => l.kind === kind).length;
  return (
    <figure className="feed-ask-change">
      <figcaption><span>{asked.path}</span> <ins>+{count('add')}</ins> <del>−{count('remove')}</del></figcaption>
      {asked.lines.length > 0 && <DiffLines lines={asked.lines} path={asked.path} />}
    </figure>
  );
}

/** What the agent asks for, and what the user can say. */
export function AskCard({ ask, chat, onAnswer, onComments, Plan }: { ask: Ask; chat: Chat; onAnswer(option: string | null): unknown; onComments(message: string): Promise<unknown>; Plan: ComponentType<PlanToReview> }) {
  const by = chat.subagents.find((a) => a.id === ask.of);
  const asked = useMemo(() => askedOf(ask, chat.folder), [ask, chat.folder]);
  const plan = asked.find((a): a is Extract<Asked, { type: 'plan' | 'rest' | 'about' | 'command' }> => a.type === 'plan');
  // What a subagent has planned is for the agent that has sent it, and comments would go to that one.
  if (plan && plan.text.trim() && !by) {
    const others = asked.filter((a) => a !== plan);
    return (
      <Plan chat={chat.id} text={plan.text} title={ask.title} onComments={onComments} answers={ask.options.map(({ id, name, kind }) => ({ name, kind: kind === 'allow_always' ? 'always' : kind?.startsWith('allow') ? 'allow' : kind?.startsWith('reject') ? 'reject' : undefined, run: () => onAnswer(id) }))}>
        {plan.text.length > MOST && <p className="feed-plan-note">The plan is longer than this. The rest is not shown.</p>}
        {others.length > 0 && <div className="feed-asked">{others.map((a, i) => <AskedView key={i} asked={a} />)}</div>}
      </Plan>
    );
  }
  return (
    <div className="dt-perm-card" role="group" aria-label={ask.title}>
      <div className="dt-perm-header">
        <ShieldAlert size={15} className="dt-perm-icon" />
        <span className="dt-perm-title">{by && `Subagent ${by.number} (${by.title}) · `}{ask.title}</span>
        {ask.kind && <span className="dt-perm-kind">{ask.kind}</span>}
      </div>
      {asked.length > 0 && <div className="feed-asked">{asked.map((a, i) => <AskedView key={i} asked={a} />)}</div>}
      <div className="dt-perm-actions">
        {ask.options.map((o) => (
          <button key={o.id} type="button" className="dt-perm-btn" data-variant={o.kind?.startsWith('allow') ? 'allow' : o.kind?.startsWith('reject') ? 'reject' : 'neutral'} onClick={() => onAnswer(o.id)}>
            {o.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** On a page, every script could press a button. So the question is in a frame that belongs to the core. */
export function AskFrame({ at, chat }: { at: string; chat: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const onMessage = ({ source, data }: MessageEvent) => {
      if (source === frame.current?.contentWindow && typeof data?.vibeness?.askHeight === 'number') setHeight(data.vibeness.askHeight);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  return <iframe ref={frame} title="Permission" src={`${at}?chat=${encodeURIComponent(chat)}`} style={{ height }} />;
}
