import { Progress } from '@vibeness/ui';
import { AgentUsage, feature, useAfterAnswers, type Chat } from '@vibeness/sdk/window/internal';
import { periodOf, type Group } from './usage.ts';
import './antigravity.css';

const LITTLE = 20;
const timeOf = (at: string) => new Date(at).toLocaleString([], { ...(Date.parse(at) - Date.now() > 20 * 3_600_000 && { weekday: 'short' }), hour: '2-digit', minute: '2-digit' });
const big = (words: string) => words[0]!.toUpperCase() + words.slice(1);

export default feature((v) => {
  function Quota({ chat, isShort }: { chat: Chat; isShort: boolean }) {
    const groups = useAfterAnswers(chat, () => v.call<Group[] | null>('usage', { chat: chat.id }));
    if (!groups) return null;
    const model = chat.options.find((o) => o.kind === 'model');
    const name = model?.choices.find((c) => c.id === model.current)?.name ?? '';
    const own = groups.find((g) => g.models.some((m) => name.includes(m)));
    if (isShort) {
      const left = Math.min(100, ...(own?.buckets.map((b) => b.left) ?? []));
      return left <= LITTLE ? <small className="agy-little">{left}% left</small> : null;
    }
    // The one that this chat uses comes first.
    return [...groups].sort((a, b) => Number(b === own) - Number(a === own)).map((group) => (
      <section key={group.name} className="agy-usage" aria-label={group.name}>
        <h4 title={group.models.join(', ')}>{group.name}, left</h4>
        {group.buckets.map((b) => (
          <div key={b.window}>
            <Progress value={b.left} label={big(periodOf(b.window))} />
            {b.left < 100 && b.resetsAt && <small>Resets {timeOf(b.resetsAt)}</small>}
          </div>
        ))}
      </section>
    ));
  }
  v.add(AgentUsage, { agent: 'antigravity.agent', render: Quota });
});
