import type { Profile } from '../base/profiles.ts';
import { derived, type Cell, type Readable } from '../kernel/cell.ts';
import type { WindowApi } from '../sdk/window-internal.tsx';
import type { Connection } from './connection.ts';

interface Window {
  connection: Connection;
  /** Of this computer. */
  profiles: Readable<Profile[]>;
  /** Where new chats start: a host, or null for this computer. */
  host: Cell<string | null>;
  folder: Cell<string>;
  start: WindowApi['app']['start'];
  login: Cell<string | null>;
  chat: Cell<string | null>;
  /** The profile that the next window begins in. */
  remembered: Cell<string | null>;
}

/** The window is in one profile. Where new chats start, and with what, is kept there, so that tasks begin in the same way. */
export function keepProfile({ connection, profiles: own, host, folder, start, login, chat, remembered }: Window): void {
  const { profile } = connection;
  const isOwner = () => connection.client.get().kind === 'owner';
  /** A host has the same profile with a folder, an agent and models of its own. */
  const profiles = derived(() => (host.get() === null ? own.get() : (connection.state<Profile[]>(`${host.get()}/base.profiles`).get() ?? [])));
  const current = () => profiles.get().find((p) => p.id === profile.get());
  const kept = () => {
    const { agent, wants } = current()!;
    return { ...(agent !== undefined && { agent }), wants: (agent !== undefined && wants[agent]) || {} };
  };
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const takeStart = () => void (same(start.get(), kept()) || start.set(kept()));
  /** The folder that the profile had when it was taken from there. */
  let before = '';
  const placeNow = () => JSON.stringify([host.get(), profile.get(), current()?.folder]);
  const take = () => {
    before = placeNow();
    if (!isOwner()) return;
    // Nothing is known of that host yet, and a folder of this computer is none of its.
    if (!current()) return void (host.get() !== null && folder.set(''));
    folder.set(current()!.folder);
    takeStart();
  };

  if (remembered.get()) profile.set(remembered.get()!);
  profile.subscribe(() => {
    remembered.set(profile.get());
    // It is one of the profile before.
    chat.set(null);
    host.set(null);
    login.set(null);
    take();
  });
  // It may be gone with a home folder that was changed.
  const isGone = () => isOwner() && own.get().length > 0 && !own.get().some((p) => p.id === profile.get());
  own.subscribe(() => isGone() && profile.set(own.get()[0]!.id));
  profiles.subscribe(() => {
    if (isGone()) return;
    // Something else about it, such as its name or its agent, does not undo the folder that was chosen for the next chat.
    if (placeNow() === before) return void (isOwner() && current() && takeStart());
    take();
  });
  start.subscribe(() => {
    if (!isOwner() || !current() || same(start.get(), kept())) return;
    const agents = connection.own<Array<{ id: string }>>('base.agents', host.get).get();
    const { agent = agents?.[0]?.id, wants } = start.get();
    if (agent !== undefined) void connection.call('profiles.change', { id: profile.get(), agent, wants: { [agent]: wants } }, host.get());
  });
}
