import { ChatPlaces, feature } from '@vibeness/sdk';
import { adopt, chatsIn, EMPTY_LAYOUT, placeNew, readLayout, type Kept } from './layout.ts';

/** Keeps the user's order of the chats of each profile, gives a place to new ones and drops those that are gone. */
export default feature((v) => {
  const places = v.read(ChatPlaces);
  const layouts = v.stateOf<Kept>('layout', { rev: 0, ...EMPTY_LAYOUT });

  const keep = (profile: string, wanted: unknown): number => {
    const state = layouts(profile);
    const all = v.chats.everywhere.get();
    // A damaged chat may not know its profile any more. It keeps its place until it can be read again.
    const here = new Set(all.filter((c) => c.profile === profile || c.error !== null).map((c) => c.id));
    let known = readLayout(wanted, (id) => !here.has(id));
    const placed = new Set(chatsIn([...known.pinned, ...known.items]));
    if (all.some((c) => c.profile === profile && !placed.has(c.id)))
      for (const { value } of places.get()) known = adopt(known, readLayout(value(profile), (id) => placed.has(id) || !here.has(id)));
    const layout = placeNew(known, all.filter((c) => c.profile === profile).map((c) => c.id));
    const { rev, ...before } = state.get();
    if (JSON.stringify(layout) !== JSON.stringify(before)) state.set({ rev: rev + 1, ...layout });
    return state.get().rev;
  };
  // Of two windows, the last change wins. The window names the profile: it may have gone on to another one.
  v.action('arrange', ({ profile, layout }: { profile: string; layout: unknown }) => keep(profile, layout));

  /** Also those whose last chat is gone. */
  const profiles = new Set<string>();
  const follow = () => {
    for (const { profile } of v.chats.everywhere.get()) profiles.add(profile);
    for (const profile of profiles) keep(profile, layouts(profile).get());
  };
  follow();
  v.chats.everywhere.subscribe(follow);
});
