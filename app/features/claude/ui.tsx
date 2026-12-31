import { Progress } from '@vibeness/ui';
import { AgentUsage, feature, useAfterAnswers, type Chat } from '@vibeness/sdk/window/internal';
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
  v.add(AgentUsage, { agent: 'claude.agent', render: Plan });
});
