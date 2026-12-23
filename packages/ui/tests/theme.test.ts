import { expect, test } from 'bun:test';
import { DEFAULT_APPEARANCE, parseAppearance, themeOf } from '../src/theme';

test('keeps the settings of the previous version', () => {
  expect(parseAppearance({ mode: 'light', surface: 'sand', radius: 6, density: 'compact', fadeIntensity: 'crisp' })).toEqual({
    mode: 'light',
    density: 'compact',
    ownStyle: [],
    surface: { dark: 'obsidian', light: 'sand' },
    radius: 6,
    lines: 'crisp',
  });
});

test('survives broken settings', () => {
  for (const broken of [null, 'x', [], { mode: 'blue', radius: 'big', surface: 7, ownStyle: 'claude' }]) {
    expect(parseAppearance(broken)).toEqual(DEFAULT_APPEARANCE);
  }
  expect(parseAppearance({ radius: 400 }).radius).toBe(18);
});

test('uses the style of a harness only when chosen', () => {
  const chosen = { ...DEFAULT_APPEARANCE, ownStyle: ['claude', 'unknown'] };
  expect(themeOf(DEFAULT_APPEARANCE, 'claude')).toBe('vibeness');
  expect(themeOf(chosen, 'claude')).toBe('claude');
  expect(themeOf(chosen, 'codex')).toBe('vibeness');
  expect(themeOf(chosen, 'unknown')).toBe('vibeness');
  expect(themeOf(chosen, null)).toBe('vibeness');
});
