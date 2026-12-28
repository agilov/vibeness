import { AgentTool, feature } from '@vibeness/sdk';
import { Greeting } from './api.ts';

export default feature((v) => {
  v.add(AgentTool, { description: 'Greets somebody', input: { name: { type: 'string' } }, run: ({ name }) => v.read(Greeting).get().map((g) => g.value(String(name))).join(', ') || 'nobody greets' }, { name: 'greet' });
});
