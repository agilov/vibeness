import { expect, test } from 'bun:test';
import { askedOf, changeOf, type Line } from '../src/base/asked.ts';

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
  expect(of({ file_path: '/shop/a.ts', content: 'other' }, [{ path: '/shop/a.ts', before: '1', after: '2' }])).toEqual([['a.ts', '+other']]);
  expect(of({ command: 'a\nb', description: 'Does it', timeout: 5 })).toEqual([['about', 'Does it'], ['command', 'a\nb'], ['rest', 'timeout: 5']]);
  expect(of({ command: ['zsh', '-lc', "echo 'x'"], cwd: '/' })).toEqual([['command', `zsh -lc 'echo '\\''x'\\'''`], ['rest', 'cwd: /']]);
  expect(of({ plan: '# Plan\n', planFilePath: '/p' })).toEqual([['plan', '# Plan\n'], ['rest', 'planFilePath: /p']]);
  expect(of({ command: { odd: 1 }, path: '/shop/a' })).toEqual([['rest', 'command: {\n  "odd": 1\n}\npath: /shop/a']]);
  expect(of({ description: 'x' })).toEqual([['rest', 'description: x']]);
  expect(of('words')).toEqual([['rest', 'words']]);
  expect(of([1])).toEqual([['rest', '[\n  1\n]']]);
  expect(of({})).toEqual([]);
});
