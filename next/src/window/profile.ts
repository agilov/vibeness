import type { Profile } from '../base/profiles.ts';
import type { Cell, Readable } from '../kernel/cell.ts';
import type { WindowApi } from '../sdk/window.tsx';
import type { Connection } from './connection.ts';

interface Window {
  connection: Connection;
  profiles: Readable<Profile[]>;
  folder: Cell<string>;
  start: WindowApi['app']['start'];
  chat: Cell<string | null>;
  /** The profile that the next window begins in. */
  remembered: Cell<string | null>;
}

/** The window is in one profile. Where new chats start, and with what, is kept there, so that tasks begin in the same way. */
export function keepProfile({ connection, profiles, folder, start, chat, remembered }: Window): void {
  const { profile } = connection;
  const isOwner = () => connection.client.get().kind === 'owner';
  const current = () => profiles.get().find((p) => p.id === profile.get());
  const kept = () => {
    const { agent, wants } = current()!;
    return { ...(agent !== undefined && { agent }), wants: (agent !== undefined && wants[agent]) || {} };
  };
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const take = () => {
    if (!isOwner() || !current()) return;
    folder.set(current()!.folder);
    if (!same(start.get(), kept())) start.set(kept());
  };

  if (remembered.get()) profile.set(remembered.get()!);
  profile.subscribe(() => {
    remembered.set(profile.get());
    // It is one of the profile before.
    chat.set(null);
    take();
  });
  let before = '';
  profiles.subscribe(() => {
    const all = profiles.get();
    // It may be gone with a home folder that was changed.
    if (isOwner() && all.length > 0 && !current()) return profile.set(all[0]!.id);
    // Something else about it, such as its name, does not undo what is being chosen.
    const now = JSON.stringify(current() && [current()!.folder, kept()]);
    if (now === before) return;
    before = now;
    take();
  });
  start.subscribe(() => {
    if (!isOwner() || !current() || same(start.get(), kept())) return;
    const { agent = connection.state<Array<{ id: string }>>(`base.agents@${profile.get()}`).get()?.[0]?.id, wants } = start.get();
    if (agent !== undefined) void connection.call('profiles.change', { id: profile.get(), agent, wants: { [agent]: wants } });
  });
}
