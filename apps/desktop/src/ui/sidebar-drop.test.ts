import { expect, test } from 'bun:test';
import { dropAt, type PlacedRow } from './sidebar-drop';

// a / g (open): b, h (open, empty) / f (folded, 2) / z, each 20 high
const row = (n: number, id: string, parent: string | null, index: number, depth: number, over: Partial<PlacedRow> = {}): PlacedRow => ({
  id, area: 'items', parent, index, depth, group: false, open: false, size: 0, top: n * 20, bottom: n * 20 + 20, ...over,
});
const rows = [
  row(0, 'a', null, 0, 0),
  row(1, 'g', null, 1, 0, { group: true, open: true, size: 2 }),
  row(2, 'b', 'g', 0, 1),
  row(3, 'h', 'g', 1, 1, { group: true, open: true }),
  row(4, 'f', null, 2, 0, { group: true, size: 2 }),
  row(5, 'z', null, 3, 0),
];
const at = (y: number, level = 0, allowed: Parameters<typeof dropAt>[3] = () => true) => {
  const drop = dropAt(rows, y, level, allowed);
  return drop && `${drop.place.group ?? 'top'}:${drop.place.index}${'into' in drop ? ' into' : ` @${drop.line.y}/${drop.line.depth}`}`;
};

test('between two rows, at the ends, and into a folded group', () => {
  expect(at(2)).toBe('top:0 @0/0');
  expect(at(-50)).toBe('top:0 @0/0');
  expect(at(18)).toBe('top:1 @20/0');
  expect(at(38)).toBe('g:0 @40/1');
  expect(at(58)).toBe('g:1 @60/1');
  expect(at(90)).toBe('f:2 into');
  expect(at(84)).toBe('top:2 @80/0');
  expect(at(97)).toBe('top:3 @100/0');
  expect(at(900)).toBe('top:4 @120/0');
});

test('below the end of a group the pointer decides on the level', () => {
  expect([at(78, 0), at(78, 1), at(78, 2), at(78, 9)]).toEqual(['top:2 @80/0', 'g:2 @80/1', 'h:0 @80/2', 'h:0 @80/2']);
});

test('offers only what is allowed', () => {
  expect(at(78, 2, (p) => p.group !== 'h')).toBe('g:2 @80/1');
  expect(at(90, 0, (p) => p.group === null)).toBe('top:3 @100/0');
  expect(at(58, 1, () => false)).toBeNull();
  expect(dropAt([], 5, 0, () => true)).toBeNull();
});
