import { AgentKind, feature, findProgram } from '@vibeness/sdk';

export default feature((v) =>
  v.add(AgentKind, {
    title: 'Antigravity',
    command: () => {
      const agy = findProgram('agy');
      return agy ? { command: agy, args: ['acp'] } : { missing: 'Antigravity is not installed: https://antigravity.google' };
    },
  }, { name: 'agent', order: -10 }),
);
