import { AgentKind, feature, type LoginOf } from '@vibeness/sdk/internal';
import type { FoundSession } from './types.ts';

const RECENT = 10;
const FOUND = 30;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Opens what was said to the programs of the agents, without Vibeness. */
export default feature((v) => {
  /** The chats that were made, by profile, agent and session. */
  const known = v.state<{ sessions: Record<string, string> }>('known', { sessions: {} }, { view: () => ({ sessions: {} }) });

  const loginIn = (agent: string, profile: string): LoginOf => v.profiles.loginOf(profile, v.read(AgentKind).get().get(agent)!.feature);
  const cameFrom = (profile: string, agent: string, session: string): string | null => {
    const own = known.get().sessions[`${profile} ${agent} ${session}`];
    if (own && v.chats.has(own)) return own;
    return v.chats.list.get().find((c) => c.profile === profile && c.agent === agent && c.session === session)?.id ?? null;
  };

  /** The last ones, or those with all the words in their title or folder. */
  v.action('sessions', async ({ query }: { query: string }, _, profile): Promise<{ found: FoundSession[]; more: number; errors: string[] }> => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const errors: string[] = [];
    const lists = await Promise.all(
      [...v.read(AgentKind).get()].map(async ([agent, { value }]) => {
        try {
          return ((await value.sessions?.list(loginIn(agent, profile))) ?? []).map((s) => ({ ...s, agent }));
        } catch (error) {
          errors.push(`${value.title}: ${messageOf(error)}`);
          return [];
        }
      }),
    );
    const all = lists.flat().filter(({ title, folder }) => words.every((w) => `${title} ${folder}`.toLowerCase().includes(w))).sort((a, b) => b.at - a.at);
    const found = all.map(({ agent, id, title, folder, at }) => ({ agent, id, title, folder, at, chat: cameFrom(profile, agent, id) }));
    // Without a question, only what is not here is of interest.
    const shown = words.length > 0 ? found : found.filter((s) => s.chat === null);
    const most = words.length > 0 ? FOUND : RECENT;
    return { found: shown.slice(0, most), more: Math.max(0, shown.length - most), errors };
  });

  const opening = new Map<string, Promise<string>>();
  /** As a copy: what is said here does not go into the conversation of the program. Returns the chat. */
  v.action('open', ({ agent, id }: { agent: string; id: string }, _, profile): Promise<string> => {
    const key = `${profile} ${agent} ${id}`;
    const open = async () => {
      const there = cameFrom(profile, agent, id);
      if (there) return there;
      const kept = await v.read(AgentKind).get().get(agent)?.value.sessions?.read(loginIn(agent, profile), id);
      if (!kept) throw new Error('This chat is gone, or nothing was said in it');
      // One that was removed here may come again: the user has asked for this very one.
      const chat = await v.chats.bring({ ...kept, profile, agent, key: `${key} ${Date.now()}`, session: id, copy: true });
      known.set({ sessions: { ...known.get().sessions, [key]: chat } });
      return chat;
    };
    let one = opening.get(key);
    if (!one) opening.set(key, (one = open().finally(() => opening.delete(key))));
    return one;
  });
});
