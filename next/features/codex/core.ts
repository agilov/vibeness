import { AgentKind, feature, findProgram } from '@vibeness/sdk';

export default feature((v) =>
  v.add(AgentKind, {
    title: 'Codex',
    command: () => {
      if (!findProgram('codex')) return { missing: 'Codex is not installed: https://developers.openai.com/codex/cli' };
      const adapter = findProgram('codex-acp');
      if (adapter) return { command: adapter, args: [] };
      const npx = findProgram('npx');
      return npx ? { command: npx, args: ['-y', '@agentclientprotocol/codex-acp'] } : { missing: 'Codex needs Node.js here: https://nodejs.org' };
    },
  }, { name: 'agent', order: -20 }),
);
