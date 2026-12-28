import os from 'node:os';
import path from 'node:path';
import { AgentKind, askProgram, feature, findProgram, loginIn, type Account, type LoginOf } from '@vibeness/sdk';
import { listSessions, readSession } from './sessions.ts';

const KEYS = ['OPENAI_API_KEY', 'CODEX_API_KEY'];
const env = loginIn('CODEX_HOME', '.codex', KEYS);
/** Where its program keeps everything for this login. */
const folderOf = (profile: LoginOf): string => {
  const own = env(profile).CODEX_HOME;
  return own ?? (own === undefined ? process.env.CODEX_HOME : undefined) ?? path.join(os.homedir(), '.codex');
};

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
    // No `confined`: its tools can only be taken away one by one, by name. With version 0.179 it still read files, through a
    // server for JavaScript that it brings along, and the next version may bring another one.
    command: () => {
      if (!findProgram('codex')) return { missing: 'Codex is not installed: https://developers.openai.com/codex/cli' };
      const adapter = findProgram('codex-acp');
      if (adapter) return { command: adapter, args: [] };
      const npx = findProgram('npx');
      return npx ? { command: npx, args: ['-y', '@agentclientprotocol/codex-acp'] } : { missing: 'Codex needs Node.js here: https://nodejs.org' };
    },
  }, { name: 'agent', order: -20 }),
);
