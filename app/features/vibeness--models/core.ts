import { feature, ModelNotes } from '@vibeness/sdk/internal';
import { keyOf, MOST, noteOf, type Notes } from './notes.ts';

export default feature((v) => {
  const notes = v.state<Notes>('notes', {}, { view: (value, client) => (client.kind === 'owner' ? value : {}) });
  v.action('describe', ({ agent, model, note }: { agent: string; model: string; note: string }, client) => {
    if (client.kind !== 'owner') throw new Error('Only the owner describes models');
    const [of, key] = [String(agent).slice(0, 200), keyOf(String(model)).slice(0, 200)];
    if (!of || !key) throw new Error('Say which model is meant');
    const text = String(note).replace(/\s+/g, ' ').trim().slice(0, MOST);
    const { [key]: _, ...others } = notes.get()[of] ?? {};
    notes.set({ ...notes.get(), [of]: text ? { ...others, [key]: text } : others });
  });
  v.add(ModelNotes, (agent, model) => noteOf(notes.get(), agent, model));
});
