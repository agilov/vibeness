import { AgentKind, feature, findProgram } from '@vibeness/sdk';

export default feature((v) =>
  v.add(AgentKind, {
    title: 'Claude Code',
    command: () => {
      if (!findProgram('claude')) return { missing: 'Claude Code is not installed: https://docs.anthropic.com/en/docs/claude-code' };
      const adapter = findProgram('claude-agent-acp');
      if (adapter) return { command: adapter, args: [] };
      const npx = findProgram('npx');
      return npx ? { command: npx, args: ['-y', '@agentclientprotocol/claude-agent-acp'] } : { missing: 'Claude Code needs Node.js here: https://nodejs.org' };
    },
  }, { name: 'agent', order: -30 }),
);
