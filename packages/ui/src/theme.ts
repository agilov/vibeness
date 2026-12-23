import { useSyncExternalStore } from 'react';

/**
 * Themes are CSS: see tokens/ and themes/. This file only knows their names, keeps the user's
 * settings and writes both to attributes of <html>, so that a switch is a single style update.
 */

export type ThemeMode = 'dark' | 'light';
export type DarkSurface = 'obsidian' | 'slate' | 'midnight' | 'graphite' | 'warm';
export type LightSurface = 'paper' | 'snow' | 'sand';
export type Density = 'compact' | 'default' | 'comfortable';
export type LineStrength = 'subtle' | 'medium' | 'crisp';
export type ThemeId = 'vibeness' | 'claude' | 'codex' | 'antigravity';

export const THEMES: ReadonlyArray<{ id: ThemeId; label: string }> = [
  { id: 'vibeness', label: 'Vibeness' },
  { id: 'claude', label: 'Claude' },
  { id: 'codex', label: 'Codex' },
  { id: 'antigravity', label: 'Antigravity' },
];

export const SURFACES: Readonly<{
  dark: ReadonlyArray<{ id: DarkSurface; label: string }>;
  light: ReadonlyArray<{ id: LightSurface; label: string }>;
}> = {
  dark: [
    { id: 'obsidian', label: 'Obsidian' },
    { id: 'slate', label: 'Slate' },
    { id: 'midnight', label: 'Midnight' },
    { id: 'graphite', label: 'Graphite' },
    { id: 'warm', label: 'Warm Dark' },
  ],
  light: [
    { id: 'paper', label: 'Paper' },
    { id: 'snow', label: 'Snow' },
    { id: 'sand', label: 'Warm Light' },
  ],
};

export interface Appearance {
  /** Of the whole app, whatever harness the chat on screen has. */
  theme: ThemeId;
  mode: ThemeMode;
  /** Applies to every theme: geometry is shared. */
  density: Density;
  /** The Vibeness theme only. */
  surface: { dark: DarkSurface; light: LightSurface };
  radius: number;
  lines: LineStrength;
}

export const DEFAULT_APPEARANCE: Appearance = {
  theme: 'vibeness',
  mode: 'dark',
  density: 'default',
  surface: { dark: 'obsidian', light: 'paper' },
  radius: 10,
  lines: 'medium',
};

const STORAGE_KEY = 'vibeness:appearance:v3';
const V2_KEY = 'vibeness:design-system:v2';
const LINE_OPACITY: Record<LineStrength, string> = { subtle: '0.45', medium: '0.82', crisp: '1' };

const oneOf = <T extends string>(value: unknown, all: readonly T[], fallback: T): T =>
  all.includes(value as T) ? (value as T) : fallback;

/** Accepts anything, including the previous format, and returns valid settings. */
export function parseAppearance(value: unknown): Appearance {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  // The previous format had one surface, which belonged to the current mode, and `fadeIntensity`.
  const surface = (
    raw.surface && typeof raw.surface === 'object'
      ? raw.surface
      : { dark: raw.surface, light: raw.surface }
  ) as Record<string, unknown>;
  const d = DEFAULT_APPEARANCE;
  return {
    theme: oneOf(raw.theme, THEMES.map((t) => t.id), d.theme),
    mode: oneOf(raw.mode, ['dark', 'light'], d.mode),
    density: oneOf(raw.density, ['compact', 'default', 'comfortable'], d.density),
    surface: {
      dark: oneOf(surface.dark, SURFACES.dark.map((s) => s.id), d.surface.dark),
      light: oneOf(surface.light, SURFACES.light.map((s) => s.id), d.surface.light),
    },
    radius:
      typeof raw.radius === 'number' && Number.isFinite(raw.radius)
        ? Math.max(0, Math.min(18, Math.round(raw.radius)))
        : d.radius,
    lines: oneOf(raw.lines ?? raw.fadeIntensity, ['subtle', 'medium', 'crisp'], d.lines),
  };
}

function load(): Appearance {
  try {
    const saved = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(V2_KEY);
    return parseAppearance(saved ? JSON.parse(saved) : null);
  } catch {
    return DEFAULT_APPEARANCE;
  }
}

let appearance: Appearance = DEFAULT_APPEARANCE;
let stopSuspending = 0;
const listeners = new Set<() => void>();

function render(): void {
  const root = document.documentElement;
  const next: Record<string, string> = {
    theme: appearance.theme,
    mode: appearance.mode,
    density: appearance.density,
    surfaceDark: appearance.surface.dark,
    surfaceLight: appearance.surface.light,
  };
  if (Object.entries(next).some(([key, value]) => root.dataset[key] !== value)) {
    // Without this, every button would fade from the old colour to the new one at its own pace.
    root.dataset.switching = '';
    Object.assign(root.dataset, next);
    cancelAnimationFrame(stopSuspending);
    stopSuspending = requestAnimationFrame(() => {
      stopSuspending = requestAnimationFrame(() => delete root.dataset.switching);
    });
  }
  root.style.setProperty('--user-radius', `${appearance.radius}px`);
  root.style.setProperty('--user-lines', LINE_OPACITY[appearance.lines]);
}

/** Call once before the first render, so the window never shows another theme first. */
export function startAppearance(): void {
  appearance = load();
  render();
}

export function setAppearance(patch: Partial<Appearance>): void {
  appearance = parseAppearance({ ...appearance, ...patch });
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(appearance));
  } catch {
    // Storage is full or blocked: the settings last until the window closes.
  }
  render();
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useAppearance = (): Appearance => useSyncExternalStore(subscribe, () => appearance);

/** The theme on screen. Only for what CSS cannot reach, such as a canvas. */
export const useTheme = (): ThemeId => useSyncExternalStore(subscribe, () => appearance.theme);

/** The colour of the active profile. The Vibeness accent no longer follows it: it is the patina. */
export function setProfileColor(color: string): void {
  document.documentElement.style.setProperty('--profile-color', color);
}
