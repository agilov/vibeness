import { expect, test } from 'bun:test';
import { DEFAULT_APPEARANCE, parseAppearance, THEMES } from '../src/theme';

test('keeps the settings of the previous version', () => {
  expect(parseAppearance({ mode: 'light', surface: 'sand', radius: 6, density: 'compact', fadeIntensity: 'crisp' })).toEqual({
    theme: 'vibeness',
    mode: 'light',
    density: 'compact',
    surface: { dark: 'obsidian', light: 'sand' },
    radius: 6,
    lines: 'crisp',
  });
});

test('survives broken settings', () => {
  for (const broken of [null, 'x', [], { mode: 'blue', radius: 'big', surface: 7, theme: 'agy' }]) {
    expect(parseAppearance(broken)).toEqual(DEFAULT_APPEARANCE);
  }
  expect(parseAppearance({ radius: 400 }).radius).toBe(18);
});

test('one theme for the whole app', () => {
  for (const { id } of THEMES) expect(parseAppearance({ theme: id }).theme).toBe(id);
  // Before, every harness had a choice of its own. That says nothing about the app.
  const old = parseAppearance({ mode: 'light', ownStyle: ['claude'] });
  expect(old).toEqual({ ...DEFAULT_APPEARANCE, mode: 'light' });
});
