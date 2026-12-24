import { expect, test } from 'bun:test';
import { findSettings } from './settings-index';

const titles = (query: string) => findSettings(query).map((s) => s.title);

test('finds settings by their names and by other words, in English and Russian', () => {
  expect(titles('config fol')).toEqual(['Config folder']);
  expect(titles('папку конфига')).toEqual(['Config folder']);
  expect(titles('тёмная')).toEqual(['Appearance: dark or light']);
  expect(titles('темы')).toContain('Theme');
  expect(titles('импорт')).toEqual(['Import chats']);
  expect(titles('')).toEqual([]);
  expect(titles('zebra')).toEqual([]);
});
