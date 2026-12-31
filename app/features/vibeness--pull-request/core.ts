import { askProgram, feature, findProgram, idThere, keptFor, type Chat } from '@vibeness/sdk/internal';
import { FIELDS, pullOf, type Pull } from './pull.ts';

const PULL = /https:\/\/[\w.-]+\/[\w.-]+\/[\w.-]+\/pull\/\d+/g;

/** The one that the agent has opened in this chat. Others that were only talked about do not count. */
function openedIn(chat: Chat): string | null {
  for (const { parts } of chat.messages.toReversed())
    for (const part of parts.toReversed()) {
      if (part.type !== 'tool' || !part.output) continue;
      const asked = `${part.title ?? ''} ${typeof part.input === 'string' ? part.input : JSON.stringify(part.input ?? '')} ${part.name ?? ''}`;
      if (/\bpr create\b|create_pull_request/.test(asked)) return part.output.match(PULL)?.at(-1) ?? null;
    }
  return null;
}

export default feature((v) => {
  const ask = keptFor(15_000, ({ folder, url }: { folder: string; url: string | null }) => `${folder}\n${url}`, async ({ folder, url }): Promise<Pull | null> => {
    const gh = findProgram('gh');
    if (!gh) return null;
    if (!url) {
      // Of the branch that is there now. The main one has none, and a folder without a branch is no repository.
      const { out, code } = await askProgram('git', ['-c', 'core.fsmonitor=false', 'symbolic-ref', '--short', 'HEAD'], { cwd: folder });
      if (code !== 0 || /^(main|master|trunk|develop)\s*$/.test(out)) return null;
    }
    const { out, code } = await askProgram(gh, ['pr', 'view', ...(url ? [url] : []), '--json', FIELDS], { cwd: folder, timeoutMs: 15_000, env: { GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } });
    return code === 0 ? pullOf(out) : null;
  });
  v.action('look', async ({ chat }: { chat: string }, client) => {
    if (client.kind !== 'owner') throw new Error('Only in the window of the owner');
    const known = await v.chats.read(idThere(chat));
    return ask({ folder: known.folder, url: openedIn(known) });
  });
});
