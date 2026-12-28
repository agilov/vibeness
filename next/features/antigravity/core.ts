import { AgentKind, askProgram, feature, findProgram } from '@vibeness/sdk';

export default feature((v) =>
  v.add(AgentKind, {
    // It keeps its login in the keychain of the system, so it cannot have one per profile: no `env`.
    title: 'Antigravity',
    signIn: 'agy login',
    account: async () => {
      const agy = findProgram('agy');
      if (!agy) return null;
      const { code, out, errors } = await askProgram(agy, ['login', '--status']);
      // A version that does not know the question fails, too.
      if (code === null || (code !== 0 && /unknown|unrecognized|not defined|usage/i.test(out + errors))) return null;
      return { signedIn: code === 0 };
    },
    careful: { mode: 'default' },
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
