import { AgentTool, feature } from '@vibeness/sdk';
import { count, dayOf, limitsOf, ofChat, ofDay, type All, type Report } from './count.ts';

const KEEP_DAYS = 60;

export default feature((v) => {
  const spentOf = v.stateOf<All>('spent', {});
  const busy = new Set<string>();

  const update = async (id: string, profile: string, at: number) => {
    if (busy.has(id)) return;
    busy.add(id);
    try {
      const days = count(await v.chats.read(id));
      const spent = spentOf(profile);
      const oldest = dayOf(Date.now() - KEEP_DAYS * 86_400_000);
      const kept = Object.entries({ ...spent.get(), [id]: { at, days } }).filter(([, c]) => dayOf(c.at) >= oldest);
      spent.set(Object.fromEntries(kept));
    } finally {
      busy.delete(id);
    }
    look();
  };
  /** Nobody tells when a message is done, so this looks for chats that have changed. Old ones are not opened only to be counted. */
  function look() {
    const today = dayOf(Date.now());
    for (const c of v.chats.list.get())
      if (c.status !== 'working' && c.status !== 'broken' && dayOf(c.at) === today && spentOf(c.profile).get()[c.id]?.at !== c.at)
        void update(c.id, c.profile, c.at).catch((error) => console.error(`octocat--budget: ${error}`));
  }
  v.onStop(v.chats.list.subscribe(look));
  look();

  v.add(
    AgentTool,
    {
      description: 'How much of the budget of the user is spent, in this chat and today. Ask before work that takes long.',
      input: {},
      run: (_, chat): Report => {
        const all = spentOf(chat.profile).get();
        return { chat: ofChat({ [chat.id]: { at: 0, days: count(chat) } }, chat.id), today: ofDay({ ...all, [chat.id]: { at: 0, days: count(chat) } }, dayOf(Date.now())), limits: limitsOf(v.settings(chat.profile).get()) };
      },
    },
    { name: 'spent' },
  );
});
