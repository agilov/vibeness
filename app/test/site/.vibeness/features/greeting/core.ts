import { AgentTool, feature } from '@vibeness/sdk';
import { words } from './words';

export default feature((v) => {
  const count = v.state<number>('count', 0);
  v.action('greet', () => count.set(count.get() + 1));
  v.add(AgentTool, { description: 'Greets', input: {}, run: () => `${words} on ${'Bun' in globalThis ? 'Bun' : 'Node'}` }, { name: 'greet' });
});
