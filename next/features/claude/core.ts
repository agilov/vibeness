import os from 'node:os';
import path from 'node:path';
import { AgentKind, askProgram, feature, findProgram, loginIn, type Account, type LoginOf } from '@vibeness/sdk';
import { listSessions, readSession } from './sessions.ts';

/** All that touch files, commands or the network. `tools: []` removes them already; this holds if an adapter ignores it. */
const OWN_TOOLS = ['Agent', 'Bash', 'Edit', 'Glob', 'Grep', 'KillShell', 'MultiEdit', 'NotebookEdit', 'PowerShell', 'Read', 'Skill', 'Task', 'WebFetch', 'WebSearch', 'Write'];

const env = loginIn('CLAUDE_CONFIG_DIR', '.claude', ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']);
/** Where its program keeps everything for this login. */
const folderOf = (profile: LoginOf): string => {
  const own = env(profile).CLAUDE_CONFIG_DIR;
  return own ?? (own === undefined ? process.env.CLAUDE_CONFIG_DIR : undefined) ?? path.join(os.homedir(), '.claude');
};

async function account(profile: LoginOf): Promise<Account | null> {
  const claude = findProgram('claude');
  const own = env(profile);
  let status: { loggedIn?: boolean; email?: string; subscriptionType?: string; authMethod?: string } | null = null;
  try {
    if (claude) status = JSON.parse((await askProgram(claude, ['auth', 'status'], own)).out);
  } catch {
    // An old version, or it had no time.
  }
  if (status?.loggedIn) return { signedIn: true, name: [status.email, status.subscriptionType].filter(Boolean).join(' · ') || status.authMethod };
  if ({ ...process.env, ...own }.ANTHROPIC_API_KEY?.trim()) return { signedIn: true, name: 'ANTHROPIC_API_KEY' };
  return status?.loggedIn === false ? { signedIn: false } : null;
}

export default feature((v) =>
  v.add(AgentKind, {
    title: 'Claude Code',
    mark: { color: 'var(--harness-claude)', lines: 'M8 1.5v13M1.5 8h13M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2' },
    env,
    signIn: 'claude auth login',
    account,
    sessions: { list: async (profile) => listSessions(folderOf(profile)), read: async (profile, id) => readSession(folderOf(profile), id) },
    // The rules of the user and of the project may allow commands, and a page could then have them run.
    careful: { mode: 'default', meta: { claudeCode: { options: { settingSources: [] } } } },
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
