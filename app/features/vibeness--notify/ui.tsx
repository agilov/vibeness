import type { Shown } from './core.ts';
import { feature, hostOf, type ChatSummary } from '@vibeness/sdk/window/internal';

/** The window of the application has a way to its shell (`app/shell/src/notifications.rs`). A browser has none. */
interface Shell {
  invoke(command: 'notify', args: Shown & { about: string }): Promise<boolean>;
}
type Page = typeof globalThis & { __TAURI_INTERNALS__?: Shell; vibenessClicked?: string };

/** The window sees what changes in the chats of its profile, and whether somebody looks at them. The core tells the system, once for all windows. */
export default feature((v) => {
  let before = new Map<string, ChatSummary['status']>();
  const look = () => {
    // Nobody knows what goes on at a host that is away. What it was counts until it is back.
    const online = new Set(v.base.hosts.get().filter((h) => h.state === 'online').map((h) => h.id));
    // An agent that was asked by another one may need the user, too. What it says is not for them.
    const all = [...v.chats.list.get(), ...v.base.asides.get()];
    const chats = all.filter((c) => hostOf(c.id) === null || online.has(hostOf(c.id)!));
    for (const chat of chats) {
      const { id, status, aside } = chat;
      const was = before.get(id);
      if (was === undefined || was === status) continue;
      const kind = status === 'asks' ? 'asks' : was === 'working' && status === 'idle' ? 'done' : was === 'working' && status === 'failed' ? 'failed' : null;
      if (!kind || (aside && kind !== 'asks')) continue;
      const isSeen = document.hasFocus() && v.app.panes.all.get().some((p) => p.chat.get() === (aside ?? id)) && v.app.page.get() === null;
      // Without the core there is nobody to tell, and the chat itself says it anyway.
      void (isSeen ? v.call('seen', { chat: id, kind }) : tell(chat, kind)).catch(() => {});
    }
    const known = new Set(all.map((c) => c.id));
    before = new Map([...[...before].filter(([id]) => known.has(id)), ...chats.map((c) => [c.id, c.status] as const)]);
  };

  const page = globalThis as Page;
  const shell = page.__TAURI_INTERNALS__;
  const tell = async (chat: ChatSummary, kind: string) => {
    const what = await v.call<Shown | null>('tell', { chat: chat.id, title: chat.title, kind, canShow: shell !== undefined });
    if (!what || !shell) return;
    const about = JSON.stringify({ profile: v.app.profile.get(), chat: chat.aside ?? chat.id });
    // An application from before it could do this refuses, and one without a signature may not show anything.
    await shell.invoke('notify', { ...what, about }).catch(() => v.call('instead', what));
  };
  /** The user has clicked on one, perhaps before this feature was there. */
  const open = () => {
    const about = page.vibenessClicked;
    delete page.vibenessClicked;
    if (!about) return;
    const { profile, chat } = JSON.parse(about) as { profile: string; chat: string };
    if (v.profiles.get().some((p) => p.id === profile)) v.app.profile.set(profile);
    v.app.page.set(null);
    v.app.chat.set(chat);
  };
  addEventListener('vibeness:clicked', open);
  v.onStop(() => removeEventListener('vibeness:clicked', open));
  open();
  look();
  v.onStop(v.chats.list.subscribe(look));
  v.onStop(v.base.asides.subscribe(look));
});
