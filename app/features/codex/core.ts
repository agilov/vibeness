import { AgentKind, askProgram, feature, findProgram, idThere, keptFor, loginIn, type Account, type LoginOf } from '@vibeness/sdk/internal';
import { askUsage } from './ask.ts';
import { listSessions, readSession } from './sessions.ts';
import { inWords } from './usage.ts';

const KEYS = ['OPENAI_API_KEY', 'CODEX_API_KEY'];
const { env, login } = loginIn('CODEX_HOME', '.codex', KEYS);
async function account(profile: LoginOf): Promise<Account | null> {
  const codex = findProgram('codex');
  const own = env(profile);
  const { code, out, errors } = codex ? await askProgram(codex, ['login', 'status'], { env: own }) : { code: null, out: '', errors: '' };
  const said = `${out}\n${errors}`;
  // Behind the dash it shows a part of the key.
  if (code === 0 && !/not logged in/i.test(said) && /logged in/i.test(said)) return { signedIn: true, name: /logged in using (.+?)(?: - |$)/im.exec(said)?.[1] };
  const key = KEYS.find((name) => ({ ...process.env, ...own })[name]?.trim());
  if (key) return { signedIn: true, name: key };
  return /not logged in/i.test(said) ? { signedIn: false } : null;
}

/** The window and other agents ask often, and each time it starts a program. */
const usage = keptFor(2 * 60_000, login.folder, (profile: LoginOf) => askUsage(env(profile)));

export default feature((v) => {
  v.add(AgentKind, {
    title: 'Codex',
    mark: { color: 'var(--harness-codex)', lines: 'M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0-11 0', shape: 'M6 8a2 2 0 1 0 4 0a2 2 0 1 0-4 0' },
    env,
    login,
    signIn: 'codex login',
    account,
    usage: (profile) => usage(profile).then((known) => known && inWords(known)),
    sessions: { list: async (profile) => listSessions(login.folder(profile)), read: async (profile, id) => readSession(login.folder(profile), id) },
    careful: { mode: 'read-only' },
    // The mark is of the adapter, and not of the model.
    toolOf: ({ rawInput, _meta }) => (_meta?.is_mcp_tool_approval === true && rawInput?.server === 'vibeness' ? String(rawInput.tool) : null),
    command: () => {
      const codex = findProgram('codex');
      if (!codex) return { missing: 'Codex is not installed: https://developers.openai.com/codex/cli', ...(process.platform !== 'win32' && { install: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh' }) };
      // The adapter brings another one along. The user has chosen this one, signed in to it and updates it.
      const env = { CODEX_PATH: process.env.CODEX_PATH || codex };
      const adapter = findProgram('codex-acp');
      if (adapter) return { command: adapter, args: [], env };
      const npx = findProgram('npx');
      return npx ? { command: npx, args: ['-y', '@agentclientprotocol/codex-acp'], env } : { missing: 'Codex needs Node.js here: https://nodejs.org' };
    },
  }, { name: 'agent', order: -20 });
  v.action('usage', async ({ chat }: { chat: string }, client) => {
    if (client.kind !== 'owner') throw new Error('Only for the owner');
    const { profile, login: elsewhere, loginId } = await v.chats.read(idThere(chat));
    // One that came from another core with a login of its own: nobody here has that.
    return elsewhere === null ? usage(v.profiles.loginOf(profile, v.id, loginId)) : null;
  });
});
