import { useEffect, useState, type ReactNode } from 'react';
import { Progress } from '@vibeness/ui';
import { AgentContext, AgentUsage, feature, useAfterAnswers, type Chat } from '@vibeness/sdk/window/internal';
import type { ContextPart } from './context.ts';
import type { Usage, Window } from './usage.ts';
import './claude.css';

const LITTLE = 20;
const timeOf = (at: string) => new Date(at).toLocaleString([], { ...(Date.parse(at) - Date.now() > 20 * 3_600_000 && { weekday: 'short' }), hour: '2-digit', minute: '2-digit' });

export default feature((v) => {
  const One = ({ name, of }: { name: string; of: Window }) => (
    <div className="claude-window">
      <Progress value={100 - of.used} label={name} />
      {of.used > 0 && of.resetsAt && <small>Resets {timeOf(of.resetsAt)}</small>}
    </div>
  );

  function Plan({ chat, isShort }: { chat: Chat; isShort: boolean }) {
    const usage = useAfterAnswers(chat, () => v.call<Usage | null>('usage', { chat: chat.id }));
    if (!usage) return null;
    const { plan, session, week, models, extra } = usage;
    if (isShort) {
      const model = chat.options.find((o) => o.kind === 'model');
      const name = model?.choices.find((c) => c.id === model.current)?.name ?? '';
      const left = 100 - Math.max(...[session, week, ...models.filter((m) => name.includes(m.name))].map((w) => w?.used ?? 0));
      return left <= LITTLE ? <small className="claude-little">{left}% left</small> : null;
    }
    const money = (sum: number) => sum.toLocaleString([], { style: 'currency', currency: extra!.currency });
    return (
      <section className="claude-usage" aria-label="Claude plan">
        <h4>Claude{plan && ` ${plan[0]!.toUpperCase()}${plan.slice(1)}`}, left</h4>
        {session && <One name="Session (5 hours)" of={session} />}
        {week && <One name="Week, all models" of={week} />}
        {models.map((m) => <One key={m.name} name={`Week, ${m.name}`} of={m} />)}
        {extra && <small>Extra usage: {money(extra.used)}{extra.most !== null && ` of ${money(extra.most)}`}</small>}
      </section>
    );
  }

  const short = (tokens: number) => (tokens >= 1_000 ? `${(tokens / 1_000).toFixed(tokens < 10_000 ? 1 : 0)}k` : String(tokens));
  /** A long path says more at its end. */
  const nameOf = (name: string) => (name.length > 34 && name.includes('/') ? `…${name.slice(-32)}` : name);
  function Context({ chat, instead }: { chat: Chat; instead: ReactNode }) {
    const [parts, setParts] = useState<ContextPart[] | null | undefined>(undefined);
    useEffect(() => {
      let late = false;
      void v.call<ContextPart[] | null>('context', { chat: chat.id }).catch(() => null).then((found) => late || setParts(found));
      return () => void (late = true);
    }, [chat.id]);
    if (parts === undefined) return <small className="claude-asking" role="status">Claude Code is asked what fills it…</small>;
    if (!parts?.length) return instead;
    const most = parts[0]!.tokens;
    return (
      <ul className="claude-context" aria-label="What fills the context">
        {parts.map(({ name, tokens, inside }) => {
          const line = <><span>{name}</span><code>{short(tokens)}</code><i style={{ width: `${(tokens / most) * 100}%` }} /></>;
          return (
            <li key={name}>
              {inside.length === 0 ? <div>{line}</div> : (
                <details>
                  <summary>{line}</summary>
                  <ul>{inside.map((one) => <li key={one.name}><span title={one.name}>{nameOf(one.name)}</span><code>{short(one.tokens)}</code></li>)}</ul>
                </details>
              )}
            </li>
          );
        })}
      </ul>
    );
  }
  v.add(AgentContext, { agent: 'claude.agent', render: Context });
  v.add(AgentUsage, { agent: 'claude.agent', render: Plan });
});
