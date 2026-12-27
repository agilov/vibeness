import { Select } from '@vibeness/ui';
import { feature, useLive, type Chat, type Option } from '@vibeness/sdk/window';
import { ComposerAction } from '@features/composer';
import './choices.css';

/** Two lists are enough beside the field: model, effort and mode. What else an agent offers is behind them. */
export default feature((v) => {
  function Choice({ option, value, onChoose }: { option: Option; value: string; onChoose(value: string): void }) {
    // Longer lists begin with the usual ones, and names are clear by themselves.
    const options = option.choices.map((c) => ({ value: c.id, label: c.name }));
    return (
      <span title={option.refused ? `${option.name}: ${option.refused}` : option.name} data-refused={Boolean(option.refused)}>
        <Select className="choice" value={value} options={options} placeholder={option.name} onValueChange={onChoose} />
      </span>
    );
  }

  function View({ chat }: { chat: Chat | null }) {
    const agents = useLive(v.base.agents);
    const client = useLive(v.base.client).kind;
    const start = useLive(v.app.start);
    const profile = useLive(v.app.profile);
    const kept = useLive(v.base.profiles).find((p) => p.id === profile)?.wants;
    const agent = agents.find((a) => a.id === (chat ? chat.agent : start.agent)) ?? agents[0];
    if (!agent) return null;
    // Before the first answer, what the agent offered the last time.
    const options = chat?.options.length ? chat.options : agent.options;
    const wants = chat ? chat.wants : start.wants;
    const mine = options.filter((o) => o.kind === 'model' || o.kind === 'effort' || (o.kind === 'mode' && client === 'owner'));
    const choose = (id: string, value: string) => {
      if (chat) void v.base.call('chats.configure', { chat: chat.id, option: id, value });
      else v.app.start.set({ ...start, wants: { ...wants, [id]: value } });
    };
    return (
      <div className="choices">
        {chat ? (
          <em>{agent.title}</em>
        ) : (
          <Select
            className="choice"
            value={agent.id}
            options={agents.filter((a) => !a.missing).map((a) => ({ value: a.id, label: a.title }))}
            onValueChange={(id) => v.app.start.set({ agent: id, wants: kept?.[id] ?? {} })}
          />
        )}
        {mine.map((o) => (
          // A choice waits until the agent has taken it, or stays when there is no process to take it.
          <Choice key={o.id} option={o} value={o.refused ? o.current : (chat?.run ? o.current : (wants[o.id] ?? o.current))} onChoose={(value) => choose(o.id, value)} />
        ))}
      </div>
    );
  }
  v.add(ComposerAction, View, { order: -1 });
});
