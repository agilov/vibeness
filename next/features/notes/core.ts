import { AgentTool, feature } from '@vibeness/sdk';
import { SearchSource } from '@features/search';

export default feature((v) => {
  const notes = v.state<string[]>('all', []);
  const add = (text: string) => notes.set([...notes.get(), text]);
  v.action('add', ({ text }: { text: string }) => add(text));
  v.action('remove', ({ at }: { at: number }) => notes.set(notes.get().filter((_, i) => i !== at)));
  v.add(AgentTool, { description: 'Write a note for the user', free: true, input: { text: { type: 'string' } }, run: ({ text }) => add(text) }, { name: 'add' });
  v.add(SearchSource, (query) => notes.get().filter((n) => n.toLowerCase().includes(query)).map((title) => ({ title, detail: 'Note' })));
});
