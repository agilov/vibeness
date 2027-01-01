import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import postcss, { type Declaration, type Rule } from 'postcss';
import { SURFACES, THEMES as CHOICES } from '../src/theme';

/** The rules of docs/THEMES.md. They keep a new theme from needing a change in any component. */

const UI = path.join(import.meta.dir, '../src');
const APP = path.join(import.meta.dir, '../../../app');

const parse = (file: string) => postcss.parse(readFileSync(file, 'utf8'), { from: file });
const cssIn = (dir: string) => readdirSync(dir).filter((f) => f.endsWith('.css')).map((f) => path.join(dir, f));

function tokensIn(file: string): Set<string> {
  const names = new Set<string>();
  parse(file).walkDecls(/^--/, (d) => void names.add(d.prop));
  return names;
}
const usedIn = (value: string) => [...value.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]);

const COMPONENTS = [path.join(UI, 'primitives.css'), path.join(UI, 'reset.css'), path.join(APP, 'src/window/parts.css'), ...readdirSync(path.join(APP, 'features')).flatMap((id) => cssIn(path.join(APP, 'features', id)))];
const THEMES = cssIn(path.join(UI, 'themes'));
const geometry = tokensIn(path.join(UI, 'tokens/geometry.css'));
const defaults = tokensIn(path.join(UI, 'tokens/theme.css'));

/** Values set from theme.ts. */
const FROM_SETTINGS = new Set(['--user-radius', '--user-lines', '--profile-color']);
/** Sizes that the window sets itself, and the shell around it. */
const FROM_WINDOW = new Set(['--room', '--side', '--least', '--split', '--own-panel', '--window-controls-inset-left', '--vibeness-left', '--vibeness-right']);
/** One line in the middle of a box that is as high. */
const CENTRED = /^\.(pan-sign|desk-count|deck-note)$/;

/** Tokens somebody uses and nobody defaults: each theme has to define them. */
const required = new Set<string>();
for (const file of [...COMPONENTS, path.join(UI, 'tokens/theme.css')]) {
  const own = tokensIn(file);
  parse(file).walkDecls((d) => {
    for (const name of usedIn(d.value)) {
      if (!geometry.has(name) && !defaults.has(name) && !own.has(name) && !FROM_WINDOW.has(name)) required.add(name);
    }
  });
}

function declarations(file: string, check: (d: Declaration, selector: string) => string | false | undefined) {
  const problems: string[] = [];
  parse(file).walkDecls((d) => {
    const selector = (d.parent as Rule).selector ?? '';
    const problem = check(d, selector);
    if (problem) problems.push(`${path.basename(file)}:${d.source?.start?.line} ${selector} { ${d.prop}: ${d.value} } — ${problem}`);
  });
  return problems;
}

describe('themes', () => {
  test('there is one file per theme', () => {
    const ids = CHOICES.map((t) => t.id);
    expect(THEMES.map((f) => path.basename(f, '.css')).sort()).toEqual([...ids].sort());
    const index = readFileSync(path.join(UI, 'styles.css'), 'utf8');
    for (const id of ids) expect(index).toContain(`./themes/${id}.css`);
  });

  for (const file of THEMES) {
    const id = path.basename(file, '.css');
    const tokens = tokensIn(file);

    test(`${id} defines every token without a default`, () => {
      expect([...required].filter((name) => !tokens.has(name))).toEqual([]);
    });

    test(`${id} sets only theme tokens, never geometry`, () => {
      const surface = /^--(dark|light)-/;
      expect([...tokens].filter((t) => !required.has(t) && !defaults.has(t) && !(id === 'vibeness' && surface.test(t)) && !t.startsWith('--term-'))).toEqual([]);
      expect(declarations(file, (d) => !d.prop.startsWith('--') && 'a theme only sets tokens')).toEqual([]);
    });

    test(`${id} uses only tokens that exist`, () => {
      const known = new Set([...tokens, ...defaults, ...geometry, ...FROM_SETTINGS]);
      expect(declarations(file, (d) => usedIn(d.value).find((t) => !known.has(t)))).toEqual([]);
    });
  }

  test('the terminal palette is complete in every theme', () => {
    const palette = (file: string) => [...tokensIn(file)].filter((t) => t.startsWith('--term-')).sort();
    for (const file of THEMES) expect(palette(file)).toEqual(palette(THEMES[0]));
    expect(palette(THEMES[0])).toHaveLength(20);
  });

  test('every surface of Vibeness has its colours', () => {
    const selectors = readFileSync(path.join(UI, 'themes/vibeness.css'), 'utf8');
    for (const mode of ['dark', 'light'] as const) {
      for (const { id } of SURFACES[mode]) expect(selectors).toContain(`[data-surface-${mode}='${id}']`);
    }
  });
});

describe('contrast', () => {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5]
      .map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };

  for (const file of THEMES.filter((f) => !f.endsWith('vibeness.css'))) {
    const values: Record<string, string> = {};
    parse(file).walkDecls(/^--/, (d) => void (values[d.prop] = d.value));
    for (const [i, mode] of ['light', 'dark'].entries()) {
      const color = (name: string) => values[name].match(/#[0-9a-f]{6}/gi)!.at(values[name].startsWith('light-dark') ? i : 0)!;
      test(`${path.basename(file, '.css')}, ${mode}: text is readable`, () => {
        for (const bg of ['--bg-canvas', '--bg-sidebar', '--bg-surface', '--bg-popover']) {
          for (const text of ['--text-primary', '--text-secondary', '--text-muted', '--danger', '--success', '--warning']) {
            expect(`${text} on ${bg}: ${ratio(color(text), color(bg)) >= 4.5}`).toBe(`${text} on ${bg}: true`);
          }
        }
        expect(ratio(color('--on-accent'), color('--accent'))).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

describe('components', () => {
  test('use tokens for colours', () => {
    // The colour picker shows real colours; thumbs of switches and sliders are white in any theme.
    const allowed = /\.vn-cp-|-thumb/;
    const raw = /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|oklch|light-dark)\(/i;
    expect(COMPONENTS.flatMap((f) => declarations(f, (d, s) =>
      !allowed.test(s) && !d.prop.includes('mask') && raw.test(d.value) && 'take the colour from a token',
    ))).toEqual([]);
  });

  test('do not know which theme is on', () => {
    expect(COMPONENTS.flatMap((f) => declarations(f, (_, s) => /data-(theme|mode|surface)/.test(s) && 'add a token instead'))).toEqual([]);
  });

  test('use tokens for type, radii and fonts', () => {
    expect(COMPONENTS.flatMap((f) => declarations(f, (d, s) => {
      if (d.prop === 'font-size') return !/^(var\(--font-size-|inherit$)/.test(d.value) && 'use --font-size-*';
      if (d.prop === 'line-height') return !CENTRED.test(s) && !/^(var\(--leading-|inherit$|0$|1$)/.test(d.value) && 'use --leading-*';
      if (d.prop === 'font-family') return !/^(var\(--font-|inherit$)/.test(d.value) && 'use --font-*';
      if (/radius$/.test(d.prop)) return /(?<![\d.])(?!999|0|1px|2px)\d+px/.test(d.value) && 'use --radius-*';
    }))).toEqual([]);
  });

  test('pair every text size with its line height', () => {
    const problems: string[] = [];
    for (const file of COMPONENTS) {
      parse(file).walkRules((rule) => {
        const value = (prop: string) => rule.nodes.findLast((n): n is Declaration => n.type === 'decl' && n.prop === prop)?.value;
        const size = value('font-size')?.match(/--font-size-([\w]+)/)?.[1];
        const leading = value('line-height');
        if (size && !CENTRED.test(rule.selector) && leading !== '1' && leading !== '0' && leading !== `var(--leading-${size})`) problems.push(`${path.basename(file)} ${rule.selector}: ${size} with ${leading}`);
      });
    }
    expect(problems).toEqual([]);
  });

  test('keep spacing on the 2px grid', () => {
    const odd = (value: string) => [...value.matchAll(/(-?[\d.]+)px/g)].some(([, n]) => Math.abs(+n) > 1 && +n % 2 !== 0);
    expect(COMPONENTS.flatMap((f) => declarations(f, (d) =>
      /^(padding|margin|gap|row-gap|column-gap)/.test(d.prop) && odd(d.value) && 'not on the grid',
    ))).toEqual([]);
  });

  test('use only tokens that exist', () => {
    const local = new Set(COMPONENTS.flatMap((f) => [...tokensIn(f)]));
    const known = (t: string) => local.has(t) || FROM_WINDOW.has(t) || geometry.has(t) || defaults.has(t) || THEMES.every((f) => tokensIn(f).has(t));
    expect(COMPONENTS.flatMap((f) => declarations(f, (d) => usedIn(d.value).find((t) => !known(t))))).toEqual([]);
  });
});
