import { expect, test } from 'bun:test';
import { remarkColors, swatchOf } from '../src/colors';

const plain = (color: string) => `linear-gradient(${color}, ${color})`;

test('colours as people write them', () => {
  for (const color of ['#9f1d35', '#FFF', '#333', '#9f1d3580', 'rgb(159, 29, 53)', 'rgb(159 29 53 / 50%)', 'hsl(349deg 69% 37%)', 'oklch(0.45 0.16 16)', 'color(display-p3 0.6 0.1 0.2)']) {
    expect(swatchOf(color)).toBe(plain(color));
  }
  expect(swatchOf('--accent: #9f1d35;')).toBe(plain('#9f1d35'));
  expect(swatchOf('light-dark(#fff, rgb(0, 0, 0))')).toBe('linear-gradient(90deg, #fff 50%, rgb(0, 0, 0) 50%)');
  expect(swatchOf('linear-gradient(90deg, #fff, #000 80%)')).toBe('linear-gradient(90deg, #fff, #000 80%)');
});

test('what is not a colour', () => {
  for (const text of ['#123', '#1204', '#main', '#9f1d3', 'red', 'const a = "#fff"', 'rgb(1;2)', 'linear-gradient(url(x.png), #fff)', 'linear-gradient(#fff, #000); color: red', 'light-dark(#fff)', 'var(--accent)']) {
    expect(swatchOf(text)).toBeNull();
  }
});

test('finds them in text, but not in code blocks or addresses', () => {
  const text = (value: string) => ({ type: 'text', value });
  const tree = {
    type: 'root',
    children: [
      { type: 'paragraph', children: [text('From #9f1d35 to rgb(1, 2, 3). See page#abcdef and #123.'), { type: 'inlineCode', value: '#fff' }] },
      { type: 'code', value: '#9f1d35' },
    ],
  } as { children: Array<{ type: string; children?: Array<{ type: string; value?: string; children?: Array<{ value?: string }> }> }> };
  remarkColors()(tree);
  expect(tree.children[0].children!.map((n) => (n.type === 'colorNote' ? [n.children![0].value] : n.value))).toEqual([
    'From ', ['#9f1d35'], ' to ', ['rgb(1, 2, 3)'], '. See page#abcdef and #123.', ['#fff'],
  ]);
  expect(tree.children[1].children).toBeUndefined();
});
