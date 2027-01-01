import { readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { AgentKind, askProgram, feature, findProgram, idThere, keptFor, loginIn, PromptContext, type Account, type LoginOf } from '@vibeness/sdk/internal';
import { askContext, askUsage } from './ask.ts';
import { listSessions, readSession } from './sessions.ts';
import { inWords } from './usage.ts';

const { env, login } = loginIn('CLAUDE_CONFIG_DIR', '.claude', ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN']);
async function account(profile: LoginOf): Promise<Account | null> {
  const claude = findProgram('claude');
  const own = env(profile);
  let status: { loggedIn?: boolean; email?: string; orgName?: string; subscriptionType?: string; authMethod?: string } | null = null;
  try {
    if (claude) status = JSON.parse((await askProgram(claude, ['auth', 'status'], { env: own })).out);
  } catch {
    // An old version, or it had no time.
  }
  // The organization of a single person is only their address again.
  const org = status?.email && status.orgName?.includes(status.email) ? undefined : status?.orgName;
  if (status?.loggedIn) return { signedIn: true, name: [status.email, org, status.subscriptionType].filter(Boolean).join(' · ') || status.authMethod };
  if ({ ...process.env, ...own }.ANTHROPIC_API_KEY?.trim()) return { signedIn: true, name: 'ANTHROPIC_API_KEY' };
  return status?.loggedIn === false ? { signedIn: false } : null;
}

/** The window and other agents ask often, and each time it starts a program. */
const usage = keptFor(2 * 60_000, login.folder, (profile: LoginOf) => askUsage(env(profile)));

/** What the project says to its agents. `@file` in a line of its own stands for that file. */
const MOST_RULES = 40_000;
function rulesOf(folder: string): string {
  const read = (file: string, deep: number): string => {
    const at = path.join(folder, file);
    // A page can have the agent repeat it, so nothing from outside of the project, also not through a link.
    if (!statSync(at, { throwIfNoEntry: false })?.isFile() || !realpathSync(at).startsWith(realpathSync(folder) + path.sep)) return '';
    return readFileSync(at, 'utf8').replace(/^@(\S+)[ \t]*$/gm, (line, other: string) => (deep > 0 ? read(other, deep - 1) || line : line));
  };
  return (read('CLAUDE.md', 3) || read('AGENTS.md', 3)).slice(0, MOST_RULES);
}

export default feature((v) => {
  v.add(AgentKind, {
    title: 'Claude Code',
    mark: { color: 'var(--harness-claude)', lines: 'M8 1.5v13M1.5 8h13M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2' },
    env,
    login,
    signIn: 'claude auth login',
    account,
    usage: (profile) => usage(profile).then((known) => known && inWords(known)),
    sessions: { list: async (profile) => listSessions(login.folder(profile)), read: async (profile, id) => readSession(login.folder(profile), id) },
    // The rules of the user and of the project may allow commands, and a page could then have them run.
    careful: { mode: 'default', meta: { claudeCode: { options: { settingSources: [] } } } },
    // It costs a small request after each answer, so only where somebody would see it.
    meta: ({ settings }, { isWatched }) => ({ claudeCode: { options: { promptSuggestions: isWatched && settings.suggests !== false } } }),
    toolOf: (call) => /^mcp__vibeness__(.+)$/.exec(call._meta?.claudeCode?.toolName ?? '')?.[1] ?? null,
    command: () => {
      const claude = findProgram('claude');
      if (!claude) return { missing: 'Claude Code is not installed: https://code.claude.com/docs/en/setup', ...(process.platform !== 'win32' && { install: 'curl -fsSL https://claude.ai/install.sh | bash' }) };
      // The adapter brings another one along. The user has chosen this one, signed in to it and updates it.
      const env = { CLAUDE_CODE_EXECUTABLE: process.env.CLAUDE_CODE_EXECUTABLE || claude };
      const adapter = findProgram('claude-agent-acp');
      if (adapter) return { command: adapter, args: [], env };
      const npx = findProgram('npx');
      return npx ? { command: npx, args: ['-y', '@agentclientprotocol/claude-agent-acp'], env } : { missing: 'Claude Code needs Node.js here: https://nodejs.org' };
    },
  }, { name: 'agent', order: -30 });
  v.action('usage', async ({ chat }: { chat: string }, client) => {
    if (client.kind !== 'owner') throw new Error('Only for the owner');
    const { profile, login: elsewhere, loginId } = await v.chats.read(idThere(chat));
    // One that came from another core with a login of its own: nobody here has that.
    return elsewhere === null ? usage(v.profiles.loginOf(profile, v.id, loginId)) : null;
  });
  v.action('context', async ({ chat }: { chat: string }, client) => {
    if (client.kind !== 'owner') throw new Error('Only for the owner');
    const { profile, login: elsewhere, loginId, folder, session } = await v.chats.read(idThere(chat));
    return elsewhere === null && session !== null ? askContext(env(v.profiles.loginOf(profile, v.id, loginId)), folder, session) : null;
  });
  // Without the settings of the user and the project, it does not read the rules of the project either. They are only words, so it is told them.
  v.add(PromptContext, (chat) => {
    if (!(chat.from || chat.isGuest) || chat.agent !== 'claude.agent' || chat.session !== null) return null;
    const rules = rulesOf(chat.folder);
    return rules && `The rules of this project (CLAUDE.md):\n\n${rules}`;
  }, { name: 'rules' });
});
