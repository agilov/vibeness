import { readFile, realpath } from 'node:fs/promises';
import { AgentKind, askProgram, feature, findProgram, idThere, keptFor } from '@vibeness/sdk/internal';
import { askUsage } from './ask.ts';
import { BRAIN, waitingPlan } from './plan.ts';
import { inWords } from './usage.ts';

/** The window and other agents ask often, and each time it starts a program. There is one login for all. */
const usage = keptFor(2 * 60_000, () => '', askUsage);

export default feature((v) => {
  v.add(AgentKind, {
    // It keeps its login in the keychain of the system, so it cannot have one per profile: no `env`.
    title: 'Antigravity',
    mark: { color: 'var(--harness-agy)', shape: 'M8 1.5C8.5 5.4 10.6 7.5 14.5 8C10.6 8.5 8.5 10.6 8 14.5C7.5 10.6 5.4 8.5 1.5 8C5.4 7.5 7.5 5.4 8 1.5Z' },
    signIn: 'agy login',
    account: async () => {
      const agy = findProgram('agy');
      if (!agy) return null;
      const { code, out, errors } = await askProgram(agy, ['login', '--status']);
      // A version that does not know the question fails, too.
      if (code === null || (code !== 0 && /unknown|unrecognized|not defined|usage/i.test(out + errors))) return null;
      return { signedIn: code === 0 };
    },
    usage: () => usage(null).then((known) => known && inWords(known)),
    careful: { mode: 'default' },
    toolOf: ({ name, rawInput, args }) => {
      const input = rawInput ?? args;
      return name === 'call_mcp_tool' && input?.ServerName === 'vibeness' ? String(input.ToolName) : null;
    },
    command: () => {
      const agy = findProgram('agy');
      return agy ? { command: agy, args: ['acp'] } : { missing: 'Antigravity is not installed: https://antigravity.google/docs/cli/install', ...(process.platform !== 'win32' && { install: 'curl -fsSL https://antigravity.google/cli/install.sh | bash' }) };
    },
  }, { name: 'agent', order: -10 });
  v.action('usage', (_: { chat: string }, client) => {
    if (client.kind !== 'owner') throw new Error('Only for the owner');
    return usage(null);
  });
  /** The document that waits for the user in this chat, as it is now: the agent says only what it has changed in it. */
  v.action('plan', async ({ chat }: { chat: string }, client) => {
    if (client.kind !== 'owner') throw new Error('Only for the owner');
    const plan = waitingPlan(await v.chats.read(idThere(chat)));
    if (!plan) return null;
    // The path comes from the agent, so only what is really among its documents is read.
    const file = await realpath(plan.file);
    if (!BRAIN.test(file)) throw new Error('This is not a document of Antigravity');
    return (await readFile(file, 'utf8')).slice(0, 200_000);
  });
});
