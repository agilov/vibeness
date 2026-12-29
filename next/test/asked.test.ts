import { expect, test } from 'bun:test';
import { askedOf, changeOf, compact, type Line } from '../src/base/asked.ts';

const text = (lines: Line[]) => lines.map(({ kind, text }) => `${{ add: '+', remove: '-', place: '…' }[kind!] ?? ' '}${text}`);
const numbered = (n: number, over: Record<number, string> = {}) => Array.from({ length: n }, (_, i) => over[i] ?? `line ${i}`).join('\n') + '\n';

test('a change is told by its lines, with some around them', () => {
  expect(text(changeOf({ before: 'a\nb\nc\n', after: 'a\nB\nc\n' }))).toEqual([' a', '-b', '+B', ' c']);
  expect(text(changeOf({ after: 'new\nfile\n' }))).toEqual(['+new', '+file']);
  expect(text(changeOf({ before: 'gone\n' }))).toEqual(['-gone']);
  expect(text(changeOf({}))).toEqual([]);
  // Two places that are far from each other.
  const two = text(changeOf({ before: numbered(40), after: numbered(40, { 10: 'x', 30: 'y' }) }));
  expect(two.filter((l) => /^[+-]/.test(l))).toEqual(['-line 10', '+x', '-line 30', '+y']);
  expect(two.filter((l) => l.startsWith('…'))).toEqual(['…7 lines stay as they are', '…13 lines stay as they are', '…6 lines stay as they are']);
  expect(text(changeOf({ before: 'a', after: 'a\n' })).at(-1)).toContain('line break at the end');
  // Nobody may take what was cut off for all there is.
  expect(text(changeOf({ after: `${'x'.repeat(20_000)}…` })).at(-1)).toContain('not shown');
  // Too long to compare line by line, and still nothing is missing.
  const long = text(changeOf({ before: numbered(1_500).replaceAll('line', 'old'), after: numbered(1_500) }));
  expect(long.filter((l) => l.startsWith('-'))).toHaveLength(1_500);
  expect(long.filter((l) => l.startsWith('+'))).toHaveLength(1_500);
});

test('every way of asking is understood, and nothing of it is left out', () => {
  const of = (input: unknown, diffs?: object[]) => askedOf({ input, diffs: diffs as never }, '/shop').map((a) => (a.type === 'change' ? [a.path, ...text(a.lines)] : [a.type, a.text]));
  expect(of(undefined, [{ path: '/shop/a.ts', before: '1', after: '2' }, { path: '/other/b.ts', after: '3' }])).toEqual([['a.ts', '-1', '+2'], ['/other/b.ts', '+3']]);
  expect(of({ file_path: '/shop/a.ts', old_string: '1', new_string: '2', replace_all: true })).toEqual([['a.ts', '-1', '+2'], ['rest', 'replace_all: true']]);
  // What it would write counts, and what was there is known from its call.
  expect(of({ file_path: '/shop/a.ts', content: '2' }, [{ path: '/shop/a.ts', before: '1', after: '2' }])).toEqual([['a.ts', '-1', '+2']]);
  expect(of({ file_path: '/shop/a.ts', content: 'other' }, [{ path: '/shop/a.ts', before: '1', after: '2' }])).toEqual([['a.ts', '+other'], ['a.ts', '-1', '+2']]);
  expect(of({ command: 'a\nb', description: 'Does it', timeout: 5 })).toEqual([['command', 'a\nb'], ['about', 'Does it'], ['rest', 'timeout: 5']]);
  expect(of({ command: ['zsh', '-lc', "echo 'x'"], cwd: '/' })).toEqual([['command', `zsh -lc 'echo '\\''x'\\'''`], ['rest', 'cwd: /']]);
  expect(of({ plan: '# Plan\n', planFilePath: '/p' })).toEqual([['plan', '# Plan\n'], ['rest', 'planFilePath: /p']]);
  expect(of({ command: { odd: 1 }, path: '/shop/a' })).toEqual([['rest', 'command: {\n  "odd": 1\n}\npath: /shop/a']]);
  expect(of({ description: 'x' })).toEqual([['rest', 'description: x']]);
  expect(of('words')).toEqual([['rest', 'words']]);
  expect(of([1])).toEqual([['rest', '[\n  1\n]']]);
  expect(of({})).toEqual([]);
});

test('a change deep in a long file is shown as it is', () => {
  const long = (over: Record<number, string>) => numbered(4_000, over);
  const { before, after } = compact('a', long({}), `first\n${long({ 3_900: 'x' })}`);
  expect(before!.length + after!.length).toBeLessThan(1_000);
  expect(text(changeOf({ before, after })).filter((l) => /^[+-]/.test(l))).toEqual(['+first', '-line 3900', '+x']);
  // Too much to show all of it: nothing false, and it says so.
  const whole = compact('a', undefined, numbered(4_000));
  expect(whole.after!.length).toBeLessThan(21_000);
  expect(whole.after).toContain('too long to be shown');
  expect(compact('a', 'x', 'y')).toEqual({ path: 'a', before: 'x', after: 'y' });
});

test('files that are only named are named', () => {
  const of = (ask: object) => askedOf({ kind: 'edit', ...ask }, '/shop').map((a) => (a.type === 'change' ? `${a.path} ${a.lines.map((l) => l.text)}` : a.text));
  expect(of({ diffs: [{ path: '/shop/new.ts' }], files: ['/shop/old.ts', '/shop/new.ts'] })).toEqual(['new.ts Nothing is said about what is in it', expect.stringContaining('/shop/old.ts')]);
  expect(of({})).toEqual([expect.stringContaining('does not say which files')]);
  expect(askedOf({ kind: 'execute', files: ['/shop'] }, '/shop')).toEqual([]);
});
