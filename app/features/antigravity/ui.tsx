import { Progress } from '@vibeness/ui';
import { useEffect, useState } from 'react';
import { AboveComposer, AgentUsage, feature, PlanReview, statusOf, useAfterAnswers, useLive, type Chat } from '@vibeness/sdk/window/internal';
import { waitingPlan } from './plan.ts';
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
  /** Plans that the user has put aside, by the call that has written them. */
  const aside = v.kept<string[]>('aside', [], { own: true });

  function Plan({ chat }: { chat: Chat }) {
    const Review = useLive(v.read(PlanReview))?.value;
    const isAside = useLive(aside);
    const plan = waitingPlan(chat);
    const key = plan && `${chat.id} ${plan.message} ${plan.call}`;
    const [found, setFound] = useState<{ key: string; text: string } | null>(null);
    useEffect(() => {
      if (!key) return;
      let late = false;
      // The file may be gone. Then there is the answer, which speaks of it.
      void v.call<string | null>('plan', { chat: chat.id }).catch(() => null).then((text) => late || (text?.trim() && setFound({ key, text })));
      return () => void (late = true);
    }, [key]);
    if (!Review || !key || found?.key !== key || isAside.includes(key) || statusOf(chat) !== 'idle') return null;
    const say = async (text: string) => v.app.sent.set(await v.base.call<string>('chats.send', { chat: chat.id, text }));
    const mode = chat.options.find((o) => o.kind === 'mode');
    const has = (id: string) => mode?.choices.some((c) => c.id === id) === true;
    // While it only plans, a yes alone would have it plan on.
    const begin = (to: string) => async () => {
      if (mode && mode.current !== to && has(to)) await v.base.call('chats.configure', { chat: chat.id, option: mode.id, value: to });
      await say('The plan is approved. Begin with the work.');
    };
    return (
      <Review
        chat={chat.id} text={found.text} title="Approve the plan of Antigravity?" onComments={say}
        answers={[
          { name: 'Yes, begin', kind: 'allow', run: begin(mode?.current === 'plan' ? 'default' : (mode?.current ?? '')) },
          ...(has('accept-edits') && mode?.current !== 'accept-edits' ? [{ name: 'Yes, and accept edits', kind: 'allow' as const, run: begin('accept-edits') }] : []),
          { name: 'Not now', kind: 'reject', run: () => aside.set([...aside.get().slice(-50), key]) },
        ]}
      />
    );
  }
  v.add(AboveComposer, ({ chat }) => (chat?.agent === 'antigravity.agent' ? <Plan chat={chat} /> : null), { order: 10 });
  v.add(AgentUsage, { agent: 'antigravity.agent', render: Quota });
});
