import { AgentKind, askProgram, feature, findProgram, loginIn, type Account, type LoginOf } from '@vibeness/sdk/internal';
import { listSessions, readSession } from './sessions.ts';

const { env, login } = loginIn('CLAUDE_CONFIG_DIR', '.claude', ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']);
async function account(profile: LoginOf): Promise<Account | null> {
  const claude = findProgram('claude');
  const own = env(profile);
  let status: { loggedIn?: boolean; email?: string; subscriptionType?: string; authMethod?: string } | null = null;
  try {
    if (claude) status = JSON.parse((await askProgram(claude, ['auth', 'status'], { env: own })).out);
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
    login,
    signIn: 'claude auth login',
    account,
    sessions: { list: async (profile) => listSessions(login.folder(profile)), read: async (profile, id) => readSession(login.folder(profile), id) },
    // The rules of the user and of the project may allow commands, and a page could then have them run.
    careful: { mode: 'default', meta: { claudeCode: { options: { settingSources: [] } } } },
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
