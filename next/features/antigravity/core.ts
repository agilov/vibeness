import { AgentKind, feature, findProgram } from '@vibeness/sdk';

export default feature((v) =>
  v.add(AgentKind, {
    // It keeps its login in the keychain of the system, so it cannot have one per profile: no `env`.
    title: 'Antigravity',
    careful: 'default',
    toolOf: ({ name, rawInput, args }) => {
      const input = rawInput ?? args;
      return name === 'call_mcp_tool' && input?.ServerName === 'vibeness' ? String(input.ToolName) : null;
    },
    command: () => {
      const agy = findProgram('agy');
      return agy ? { command: agy, args: ['acp'] } : { missing: 'Antigravity is not installed: https://antigravity.google' };
    },
  }, { name: 'agent', order: -10 }),
);
