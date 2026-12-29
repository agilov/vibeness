import { isGroup, type Area, type Place, type SidebarItem } from './layout.ts';

/** One visible line of the sidebar. */
export interface Row {
  id: string;
  area: Area;
  /** The group it is in, and its index there. */
  parent: string | null;
  index: number;
  depth: number;
  group: boolean;
  /** For a group: what is in it can be seen. */
  open: boolean;
  /** For a group: how much is in it. */
  size: number;
}

/** The lines of an area from top to bottom. What `isOpen` says no to is folded; chats that are not `known` are passed over. */
export function rowsOf(area: Area, items: SidebarItem[], known: (chat: string) => boolean, isOpen: (group: string, folded: boolean) => boolean): Row[] {
  const walk = (list: SidebarItem[], parent: string | null, depth: number): Row[] =>
    list.flatMap((item, index): Row[] => {
      const at = { area, parent, index, depth };
      if (!isGroup(item)) return known(item.chat) ? [{ ...at, id: item.chat, group: false, open: false, size: 0 }] : [];
      const open = isOpen(item.group, item.folded);
      return [{ ...at, id: item.group, group: true, open, size: item.items.length }, ...(open ? walk(item.items, item.group, depth + 1) : [])];
    });
  return walk(items, null, 0);
}

export type PlacedRow = Row & { top: number; bottom: number };

/** Where something would land: on a line between two rows, or in a group. */
export type Drop = { place: Place; line: { y: number; depth: number } } | { place: Place; into: string };

/**
 * Finds the place under the pointer. `rows` are those of one area from top to bottom. Below the last item of a
 * group the same line can mean this group or one around it; `level`, how far to the right the pointer is, decides.
 */
export function dropAt(rows: PlacedRow[], y: number, level: number, allowed: (place: Place) => boolean): Drop | null {
  if (rows.length === 0) return null;
  const at = Math.max(0, rows.findIndex((r) => y < r.bottom) === -1 ? rows.length - 1 : rows.findIndex((r) => y < r.bottom));
  const row = rows[at];
  const part = (y - row.top) / Math.max(1, row.bottom - row.top);

  if (row.group && !row.open && part > 0.25 && part < 0.75) {
    const place = { area: row.area, group: row.id, index: row.size };
    if (allowed(place)) return { place, into: row.id };
  }

  const after = part >= 0.5;
  const above = after ? row : rows[at - 1];
  const below = after ? rows[at + 1] : row;
  if (!above) {
    const place = { area: row.area, group: null, index: 0 };
    return allowed(place) ? { place, line: { y: row.top, depth: 0 } } : null;
  }

  const lowest = below?.depth ?? 0;
  const highest = above.depth + (above.group && above.open ? 1 : 0);
  const placeOn = (depth: number): Place => {
    if (depth > above.depth) return { area: above.area, group: above.id, index: 0 };
    let row = above;
    while (row.depth > depth) row = rows.find((r) => r.id === row.parent)!;
    return { area: above.area, group: row.parent, index: row.index + 1 };
  };
  const levels = Array.from({ length: highest - lowest + 1 }, (_, i) => lowest + i);
  // The nearest level that is possible.
  levels.sort((a, b) => Math.abs(a - level) - Math.abs(b - level));
  for (const depth of levels) {
    const place = placeOn(depth);
    if (allowed(place)) return { place, line: { y: above.bottom, depth } };
  }
  return null;
}
