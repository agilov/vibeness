/**
 * How the user has arranged the chats of a profile. Nothing here sorts anything: every place comes from the user,
 * except that a chat without one goes to the top. Both halves run this.
 */
export interface ChatItem {
  /** Its id. */
  chat: string;
  /** Pinned from this group, and goes back there. */
  from?: string;
}
export interface GroupItem {
  /** Its id. */
  group: string;
  name: string;
  folded: boolean;
  items: SidebarItem[];
  from?: string;
}
export type SidebarItem = ChatItem | GroupItem;
export type Area = 'pinned' | 'items';

export interface SidebarLayout {
  pinned: SidebarItem[];
  items: SidebarItem[];
}
/** What the core keeps. `rev` grows with every change, so a window knows whether the core has got its last one. */
export type Kept = SidebarLayout & { rev: number };

/** A place: in an area or a group of it, before the item with this index. */
export interface Place {
  area: Area;
  group: string | null;
  index: number;
}

export const MAX_DEPTH = 3;
export const EMPTY_LAYOUT: SidebarLayout = { pinned: [], items: [] };

export const isGroup = (item: SidebarItem): item is GroupItem => 'group' in item;
export const idOf = (item: SidebarItem): string => (isGroup(item) ? item.group : item.chat);
/** Levels of groups in an item. */
const heightOf = (item: SidebarItem): number => (isGroup(item) ? 1 + Math.max(0, ...item.items.map(heightOf)) : 0);

/** Where an item is, and how many groups are around it. */
export function find(layout: SidebarLayout, id: string): (Place & { item: SidebarItem; depth: number }) | null {
  const search = (list: SidebarItem[], area: Area, group: string | null, depth: number): ReturnType<typeof find> => {
    for (const [index, item] of list.entries()) {
      if (idOf(item) === id) return { area, group, index, item, depth };
      const inside = isGroup(item) ? search(item.items, area, item.group, depth + 1) : null;
      if (inside) return inside;
    }
    return null;
  };
  return search(layout.pinned, 'pinned', null, 0) ?? search(layout.items, 'items', null, 0);
}

/** Changes the list of one group, or the top one of an area. */
function change(layout: SidebarLayout, area: Area, group: string | null, by: (list: SidebarItem[]) => SidebarItem[]): SidebarLayout {
  const inside = (list: SidebarItem[]): SidebarItem[] =>
    list.map((item) => (!isGroup(item) ? item : { ...item, items: item.group === group ? by(item.items) : inside(item.items) }));
  return { ...layout, [area]: group === null ? by(layout[area]) : inside(layout[area]) };
}

const without = (list: SidebarItem[], id: string) => list.filter((item) => idOf(item) !== id);
const insert = (list: SidebarItem[], index: number, item: SidebarItem) => [...list.slice(0, index), item, ...list.slice(index)];

export function canMove(layout: SidebarLayout, id: string, to: Place): boolean {
  const from = find(layout, id);
  // Pinning is a decision of its own, not a side effect of dragging.
  if (!from || from.area !== to.area) return false;
  if (to.group === null) return true;
  const target = find(layout, to.group);
  if (!target || !isGroup(target.item) || target.area !== to.area) return false;
  if (isGroup(from.item) && (from.item.group === to.group || find({ ...EMPTY_LAYOUT, items: from.item.items }, to.group))) return false;
  return target.depth + 1 + heightOf(from.item) <= MAX_DEPTH;
}

export function move(layout: SidebarLayout, id: string, to: Place): SidebarLayout {
  const from = find(layout, id);
  if (!from || !canMove(layout, id, to)) return layout;
  // Taking it out moves up what follows it.
  const index = from.group === to.group && from.index < to.index ? to.index - 1 : to.index;
  if (from.group === to.group && from.index === index) return layout;
  const { from: _, ...item } = from.item;
  return change(change(layout, from.area, from.group, (list) => without(list, id)), to.area, to.group, (list) =>
    insert(list, index, (to.area === 'pinned' ? from.item : item) as SidebarItem),
  );
}

/** One place up or down in its own list. */
export function step(layout: SidebarLayout, id: string, by: 1 | -1): SidebarLayout {
  const at = find(layout, id);
  if (!at) return layout;
  const index = at.index + (by === 1 ? 2 : -1);
  const length = listOf(layout, at).length;
  return index < 0 || index > length ? layout : move(layout, id, { ...at, index });
}

export function listOf(layout: SidebarLayout, { area, group }: Pick<Place, 'area' | 'group'>): SidebarItem[] {
  const parent = group === null ? null : find(layout, group)?.item;
  return group === null ? layout[area] : parent && isGroup(parent) ? parent.items : [];
}

/** To the end of the pinned ones. */
export function pin(layout: SidebarLayout, id: string): SidebarLayout {
  const at = find(layout, id);
  if (!at || at.area === 'pinned') return layout;
  const rest = change(layout, 'items', at.group, (list) => without(list, id));
  return { ...rest, pinned: [...rest.pinned, at.group ? { ...at.item, from: at.group } : at.item] };
}

/** Back to its group, or to the top of the rest. */
export function unpin(layout: SidebarLayout, id: string): SidebarLayout {
  const at = find(layout, id);
  if (!at || at.area !== 'pinned') return layout;
  const { from, ...item } = at.item;
  const rest = change(layout, 'pinned', at.group, (list) => without(list, id));
  const home = from ? find(rest, from) : null;
  const fits = home?.area === 'items' && home.depth + 1 + heightOf(at.item) <= MAX_DEPTH;
  return change(rest, 'items', fits ? from! : null, (list) => [item as SidebarItem, ...list]);
}

export function addGroup(layout: SidebarLayout, group: string, name: string, at: Place): SidebarLayout {
  const parent = at.group === null ? null : find(layout, at.group);
  if (parent && parent.depth + 2 > MAX_DEPTH) return layout;
  return change(layout, at.area, at.group, (list) => insert(list, at.index, { group, name, folded: false, items: [] }));
}

export function editGroup(layout: SidebarLayout, group: string, edit: Partial<Pick<GroupItem, 'name' | 'folded'>>): SidebarLayout {
  const at = find(layout, group);
  if (!at) return layout;
  return change(layout, at.area, at.group, (list) => list.map((item) => (isGroup(item) && item.group === group ? { ...item, ...edit } : item)));
}

/** What was in it moves to where it was. */
export function removeGroup(layout: SidebarLayout, group: string): SidebarLayout {
  const at = find(layout, group);
  if (!at || !isGroup(at.item)) return layout;
  const { items } = at.item;
  return change(layout, at.area, at.group, (list) => list.flatMap((item) => (idOf(item) === group ? items : [item])));
}

export function chatsIn(items: SidebarItem[]): string[] {
  return items.flatMap((item) => (isGroup(item) ? chatsIn(item.items) : [item.chat]));
}

/** Puts chats where `from` has them, with their groups, and each behind the one before it there. What has a place keeps it. */
export function adopt(layout: SidebarLayout, from: SidebarLayout): SidebarLayout {
  const put = (area: Area, group: string | null, items: SidebarItem[]): void =>
    items.forEach((item, i) => {
      if (isGroup(item) && chatsIn(item.items).length === 0) return;
      if (!find(layout, idOf(item))) {
        const at = group === null ? { area } : find(layout, group)!;
        const list = listOf(layout, { area: at.area, group });
        const placeOf = (other: SidebarItem | undefined) => (other ? list.findIndex((known) => idOf(known) === idOf(other)) : -1);
        const before = items.slice(0, i).findLast((other) => placeOf(other) !== -1);
        const after = items.slice(i + 1).find((other) => placeOf(other) !== -1);
        const index = before ? placeOf(before) + 1 : after ? placeOf(after) : area === 'pinned' ? list.length : 0;
        layout = change(layout, at.area, group, (all) => insert(all, index, isGroup(item) ? { ...item, items: [] } : item));
      }
      if (isGroup(item)) put(area, item.group, item.items);
    });
  put('pinned', null, from.pinned);
  put('items', null, from.items);
  return layout;
}

/** Gives a place to the chats that have none. `chats`: the newest first. */
export function placeNew(layout: SidebarLayout, chats: string[]): SidebarLayout {
  const known = new Set(chatsIn([...layout.pinned, ...layout.items]));
  const missing = chats.filter((id) => !known.has(id));
  return missing.length === 0 ? layout : { ...layout, items: [...missing.map((chat) => ({ chat })), ...layout.items] };
}

/** Reads what a file or a window says, and drops what makes no sense. `isGone`: chats that are not there any more. */
export function readLayout(raw: unknown, isGone: (chat: string) => boolean = () => false): SidebarLayout {
  const seen = new Set<string>();
  const once = (id: unknown): id is string => {
    if (typeof id !== 'string' || !id || seen.has(id)) return false;
    seen.add(id);
    return true;
  };
  const read = (list: unknown, depth: number): SidebarItem[] =>
    (Array.isArray(list) ? list : []).flatMap((value): SidebarItem[] => {
      const item = (value ?? {}) as Record<string, unknown>;
      const from = typeof item.from === 'string' ? { from: item.from } : {};
      if (typeof item.group === 'string') {
        if (!once(item.group)) return [];
        const items = read(item.items, depth + 1);
        if (depth >= MAX_DEPTH) return items;
        const name = typeof item.name === 'string' ? item.name.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
        return [{ group: item.group, name: name || 'Group', folded: item.folded === true, items, ...from }];
      }
      return once(item.chat) && !isGone(item.chat) ? [{ chat: item.chat, ...from }] : [];
    });
  const source = (raw ?? {}) as Record<string, unknown>;
  return { pinned: read(source.pinned, 0), items: read(source.items, 0) };
}
