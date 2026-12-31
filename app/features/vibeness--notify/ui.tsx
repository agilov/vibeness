import { feature, hostOf, type ChatSummary } from '@vibeness/sdk/window/internal';

/** The window sees what changes in the chats of its profile, and whether somebody looks at them. The core tells the system, once for all windows. */
export default feature((v) => {
  let before = new Map<string, ChatSummary['status']>();
  const look = () => {
    // Nobody knows what goes on at a host that is away. What it was counts until it is back.
    const online = new Set(v.base.hosts.get().filter((h) => h.state === 'online').map((h) => h.id));
    // An agent that was asked by another one may need the user, too. What it says is not for them.
    const all = [...v.chats.list.get(), ...v.base.asides.get()];
    const chats = all.filter((c) => hostOf(c.id) === null || online.has(hostOf(c.id)!));
    for (const { id, title, status, aside } of chats) {
      const was = before.get(id);
      if (was === undefined || was === status) continue;
      const kind = status === 'asks' ? 'asks' : was === 'working' && status === 'idle' ? 'done' : was === 'working' && status === 'failed' ? 'failed' : null;
      if (!kind || (aside && kind !== 'asks')) continue;
      const isSeen = document.hasFocus() && v.app.chat.get() === (aside ?? id) && v.app.page.get() === null;
      // Without the core there is nobody to tell, and the chat itself says it anyway.
      void v.call(isSeen ? 'seen' : 'tell', { chat: id, title, kind }).catch(() => {});
    }
    const known = new Set(all.map((c) => c.id));
    before = new Map([...[...before].filter(([id]) => known.has(id)), ...chats.map((c) => [c.id, c.status] as const)]);
  };
  look();
  v.onStop(v.chats.list.subscribe(look));
  v.onStop(v.base.asides.subscribe(look));
});
