import { Progress } from '@vibeness/ui';
import { AgentUsage, feature, useAfterAnswers, type Chat } from '@vibeness/sdk/window/internal';
import { periodOf, type Usage } from './usage.ts';
import './codex.css';

const LITTLE = 20;
const timeOf = (at: number) => new Date(at).toLocaleString([], { ...(at - Date.now() > 20 * 3_600_000 && { weekday: 'short' }), hour: '2-digit', minute: '2-digit' });
const big = (words: string) => words[0]!.toUpperCase() + words.slice(1);

export default feature((v) => {
  function Plan({ chat, isShort }: { chat: Chat; isShort: boolean }) {
    const usage = useAfterAnswers(chat, () => v.call<Usage | null>('usage', { chat: chat.id }));
    if (!usage) return null;
    const { plan, limits, credits } = usage;
    if (isShort) {
      const left = 100 - Math.max(0, ...limits.filter((l) => l.name === null).flatMap((l) => l.windows.map((w) => w.used)));
      // With credits it goes on.
      return left <= LITTLE && !credits ? <small className="codex-little">{left}% left</small> : null;
    }
    return (
      <section className="codex-usage" aria-label="Codex plan">
        <h4>Codex{plan && plan !== 'unknown' && ` ${big(plan)}`}, left</h4>
        {limits.flatMap(({ name, windows }) => windows.map((w) => (
          <div key={`${name} ${w.minutes}`}>
            <Progress value={100 - w.used} label={name ? `${name}, ${periodOf(w)}` : big(periodOf(w))} />
            {w.used > 0 && w.resetsAt && <small>Resets {timeOf(w.resetsAt)}</small>}
          </div>
        )))}
        {credits && <small>Credits: {credits}</small>}
      </section>
    );
  }
  v.add(AgentUsage, { agent: 'codex.agent', render: Plan });
});
