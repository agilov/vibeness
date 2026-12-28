import { execFileSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { AgentKind, askProgram, feature, findProgram, loginIn, type Account, type LoginOf, type McpServer } from '@vibeness/sdk';
import { listSessions, readSession } from './sessions.ts';

const KEYS = ['OPENAI_API_KEY', 'CODEX_API_KEY'];
const env = loginIn('CODEX_HOME', '.codex', KEYS);
/** Where its program keeps everything for this login. */
const folderOf = (profile: LoginOf): string => {
  const own = env(profile).CODEX_HOME;
  return own ?? (own === undefined ? process.env.CODEX_HOME : undefined) ?? path.join(os.homedir(), '.codex');
};

/** All in Codex that reaches files, commands, the network or other accounts of the user. */
const OWN_TOOLS = [
  'apps', 'browser_use', 'browser_use_external', 'computer_use', 'goals', 'hooks', 'image_generation', 'in_app_browser', 'multi_agent', 'plugins', 'remote_plugin',
  'shell_snapshot', 'shell_tool', 'skill_mcp_dependency_install', 'sleep_tool', 'tool_suggest', 'unified_exec', 'unified_exec_tty', 'view_image',
];

/**
 * The servers of the user stay in the config that Codex reads, so each is turned off by its name. If they cannot be listed
 * soon, this throws, and nothing starts.
 */
function serversBeside(name: string, login: Record<string, string | null>): string[] {
  const env = Object.fromEntries(Object.entries({ ...process.env, ...login }).filter(([, value]) => value !== null)) as NodeJS.ProcessEnv;
  try {
    const listed = JSON.parse(execFileSync(findProgram('codex') ?? 'codex', ['mcp', 'list', '--json'], { env, encoding: 'utf8', timeout: 3_000, stdio: ['ignore', 'pipe', 'ignore'] })) as Array<{ name: string }>;
    const names = listed.map(({ name }) => name);
    // Two of one name would become one with something of both.
    if (names.every((other) => typeof other === 'string' && other !== name)) return names;
  } catch {
    // As below.
  }
  throw new Error('Codex did not say which MCP servers it has, or has one called “vibeness”. So it cannot be kept from them, and a website cannot use it');
}

const configFor = ({ name, url }: McpServer, others: string[]) => ({
  web_search: 'disabled',
  // `apply_patch` cannot be taken away; without the right to write it does nothing.
  sandbox_mode: 'read-only',
  approval_policy: 'never',
  project_doc_max_bytes: 0,
  skills: { include_instructions: false },
  features: Object.fromEntries(OWN_TOOLS.map((tool) => [tool, false])),
  // It does not ask: with `never` above, a question would be a no. So the base gives it only what needs none (`silent`).
  mcp_servers: { ...Object.fromEntries(others.map((other) => [other, { enabled: false }])), [name]: { url, default_tools_approval_mode: 'approve' } },
});

async function account(profile: LoginOf): Promise<Account | null> {
  const codex = findProgram('codex');
  const own = env(profile);
  const { code, out, errors } = codex ? await askProgram(codex, ['login', 'status'], own) : { code: null, out: '', errors: '' };
  const said = `${out}\n${errors}`;
  // Behind the dash it shows a part of the key.
  if (code === 0 && !/not logged in/i.test(said) && /logged in/i.test(said)) return { signedIn: true, name: /logged in using (.+?)(?: - |$)/im.exec(said)?.[1] };
  const key = KEYS.find((name) => ({ ...process.env, ...own })[name]?.trim());
  if (key) return { signedIn: true, name: key };
  return /not logged in/i.test(said) ? { signedIn: false } : null;
}

export default feature((v) =>
  v.add(AgentKind, {
    title: 'Codex',
    mark: { color: 'var(--harness-codex)', lines: 'M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0-11 0', shape: 'M6 8a2 2 0 1 0 4 0a2 2 0 1 0-4 0' },
    env,
    signIn: 'codex login',
    account,
    sessions: { list: async (profile) => listSessions(folderOf(profile)), read: async (profile, id) => readSession(folderOf(profile), id) },
    careful: { mode: 'read-only' },
    // The mark is of the adapter, and not of the model.
    toolOf: ({ rawInput, _meta }) => (_meta?.is_mcp_tool_approval === true && rawInput?.server === 'vibeness' ? String(rawInput.tool) : null),
    silent: true,
    confined: (mcp, { env: login }) => ({ env: { CODEX_CONFIG: JSON.stringify(configFor(mcp, serversBeside(mcp.name, login))), INITIAL_AGENT_MODE: 'read-only' } }),
    command: () => {
      if (!findProgram('codex')) return { missing: 'Codex is not installed: https://developers.openai.com/codex/cli' };
      const adapter = findProgram('codex-acp');
      if (adapter) return { command: adapter, args: [] };
      const npx = findProgram('npx');
      return npx ? { command: npx, args: ['-y', '@agentclientprotocol/codex-acp'] } : { missing: 'Codex needs Node.js here: https://nodejs.org' };
    },
  }, { name: 'agent', order: -20 }),
);
