import { Input } from '@vibeness/ui';
import { Cpu } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AgentMark, feature, ModelNotes, modelsOf, Page, useLive, type AgentInfo, type Model } from '@vibeness/sdk/window/internal';
import { isDefault, MOST, noteOf, type Notes } from './notes.ts';
import './models.css';

export default feature((v) => {
  const notes = v.live<Notes>('notes');

  /** What the agent says of it stands there as long as the user has written nothing. Agents hear only of what the user has written. */
  function Line({ agent, model: { name, about }, onError }: { agent: AgentInfo; model: Model; onError(text: string | null): void }) {
    const kept = noteOf(useLive(notes) ?? {}, agent.id, { name }) ?? '';
    const [note, setNote] = useState(kept);
    useEffect(() => setNote(kept), [kept]);
    const save = () => {
      if (note.trim() !== kept) void v.call('describe', { agent: agent.id, model: name, note }).then(() => onError(null), (e: Error) => onError(e.message));
    };
    return (
      <li>
        <label>
          <span>{name}</span>
          <Input value={note} maxLength={MOST} placeholder={about ?? 'Nothing is written yet'} onChange={(e) => setNote(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && save()} />
        </label>
      </li>
    );
  }

  function View() {
    const agents = useLive(v.agents).filter((a) => a.missing === null);
    const all = useLive(notes) ?? {};
    const [error, setError] = useState<string | null>(null);
    const lists = agents.map((agent) => ({ agent, models: modelsOf(agent.options.find((o) => o.kind === 'model')).filter((m) => !isDefault(m.name) && (!m.isOld || noteOf(all, agent.id, { name: m.name }))) })).filter(({ models }) => models.length > 0);
    return (
      <div className="models">
        <header>
          <h1>Models</h1>
          <p>What each one is good at, in your words, such as “routine work, quick and cheap” or “only for the hardest bugs”. Agents read this when they hand on work, and choose by it.</p>
        </header>
        {error && <p role="alert">{error}</p>}
        {lists.length === 0 && <p>An agent tells which models it has once you have used it.</p>}
        {lists.map(({ agent, models }) => (
          <section key={agent.id} aria-label={agent.title}>
            <h2><AgentMark agent={agent} size={14} /> {agent.title}</h2>
            <ul>{models.map((m) => <Line key={m.name} agent={agent} model={m} onError={setError} />)}</ul>
          </section>
        ))}
      </div>
    );
  }
  v.add(Page, { title: 'Models', icon: Cpu, render: View }, { name: 'page', order: 2 });
  v.add(ModelNotes, { of: (agent, model) => noteOf(notes.get() ?? {}, agent, model), changed: notes });
});
