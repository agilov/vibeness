import { AgentKind, feature, findProgram, loginIn } from '@vibeness/sdk';

/** All that touch files, commands or the network. `tools: []` removes them already; this holds if an adapter ignores it. */
const OWN_TOOLS = ['Agent', 'Bash', 'Edit', 'Glob', 'Grep', 'KillShell', 'MultiEdit', 'NotebookEdit', 'PowerShell', 'Read', 'Skill', 'Task', 'WebFetch', 'WebSearch', 'Write'];

export default feature((v) =>
  v.add(AgentKind, {
    title: 'Claude Code',
    env: loginIn('CLAUDE_CONFIG_DIR', '.claude', ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']),
    careful: 'default',
    confined: ({ name, type, url }) => ({
      // Without the first two, what the user has allowed for themself would hold here, too.
      meta: { claudeCode: { options: { settingSources: [], strictMcpConfig: true, permissionMode: 'default', tools: [], disallowedTools: OWN_TOOLS, mcpServers: { [name]: { type, url } } } } },
    }),
    toolOf: (call) => /^mcp__vibeness__(.+)$/.exec(call._meta?.claudeCode?.toolName ?? '')?.[1] ?? null,
    command: () => {
      if (!findProgram('claude')) return { missing: 'Claude Code is not installed: https://docs.anthropic.com/en/docs/claude-code' };
      const adapter = findProgram('claude-agent-acp');
      if (adapter) return { command: adapter, args: [] };
      const npx = findProgram('npx');
      return npx ? { command: npx, args: ['-y', '@agentclientprotocol/claude-agent-acp'] } : { missing: 'Claude Code needs Node.js here: https://nodejs.org' };
    },
  }, { name: 'agent', order: -30 }),
);
