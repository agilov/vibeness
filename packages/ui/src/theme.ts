export type ThemeMode = 'dark' | 'light';
export type SurfacePresetId =
  | 'obsidian'
  | 'slate'
  | 'midnight'
  | 'graphite'
  | 'warm'
  | 'paper'
  | 'snow'
  | 'sand';
export type DensityOption = 'compact' | 'default' | 'comfortable';
export type FadeIntensityOption = 'subtle' | 'medium' | 'crisp';

export interface DesignSystemTheme {
  mode: ThemeMode;
  surface: SurfacePresetId;
  radius: number;
  density: DensityOption;
  fadeIntensity: FadeIntensityOption;
}

export interface SurfacePreset {
  id: SurfacePresetId;
  mode: ThemeMode;
  label: string;
  swatch: string;
  canvas: string;
  sidebar: string;
  surface: string;
  elevated: string;
  border: string;
  borderStrong: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  bgCode: string;
  bgUser: string;
}

export const SURFACE_PRESETS: SurfacePreset[] = [
  // Dark surfaces
  {
    id: 'obsidian',
    mode: 'dark',
    label: 'Obsidian',
    swatch: '#141419',
    canvas: '#141419',
    sidebar: '#17171d',
    surface: '#1b1b22',
    elevated: '#24242e',
    border: '#2a2a35',
    borderStrong: '#3e3e4d',
    textPrimary: '#f1f1f5',
    textSecondary: '#a5a5b6',
    textMuted: '#747486',
    bgCode: '#0e0e13',
    bgUser: '#262040',
  },
  {
    id: 'slate',
    mode: 'dark',
    label: 'Slate',
    swatch: '#151922',
    canvas: '#12161f',
    sidebar: '#161b26',
    surface: '#1c2230',
    elevated: '#252d3f',
    border: '#2a3346',
    borderStrong: '#3f4c67',
    textPrimary: '#f0f4fa',
    textSecondary: '#a2aec4',
    textMuted: '#707e99',
    bgCode: '#0d1017',
    bgUser: '#1f2842',
  },
  {
    id: 'midnight',
    mode: 'dark',
    label: 'Midnight',
    swatch: '#0d0e14',
    canvas: '#0d0e14',
    sidebar: '#11121a',
    surface: '#161722',
    elevated: '#1f2030',
    border: '#25273a',
    borderStrong: '#393c57',
    textPrimary: '#f2f2f8',
    textSecondary: '#a1a3ba',
    textMuted: '#6f718a',
    bgCode: '#090a0f',
    bgUser: '#221d3d',
  },
  {
    id: 'graphite',
    mode: 'dark',
    label: 'Graphite',
    swatch: '#18181b',
    canvas: '#161618',
    sidebar: '#1a1a1d',
    surface: '#202024',
    elevated: '#2a2a30',
    border: '#313138',
    borderStrong: '#464650',
    textPrimary: '#f4f4f6',
    textSecondary: '#a8a8b2',
    textMuted: '#787882',
    bgCode: '#101012',
    bgUser: '#282538',
  },
  {
    id: 'warm',
    mode: 'dark',
    label: 'Warm Dark',
    swatch: '#191716',
    canvas: '#161413',
    sidebar: '#1a1816',
    surface: '#211e1c',
    elevated: '#2b2724',
    border: '#332e2a',
    borderStrong: '#4a433d',
    textPrimary: '#f5f2ef',
    textSecondary: '#b2a89f',
    textMuted: '#82786f',
    bgCode: '#100e0d',
    bgUser: '#2c2420',
  },
  // Light surfaces
  {
    id: 'paper',
    mode: 'light',
    label: 'Paper',
    swatch: '#f7f7fa',
    canvas: '#fafafc',
    sidebar: '#f2f2f6',
    surface: '#ffffff',
    elevated: '#ececf2',
    border: '#e1e1ea',
    borderStrong: '#c9c9d6',
    textPrimary: '#14141a',
    textSecondary: '#4b4b5c',
    textMuted: '#767688',
    bgCode: '#f3f3f8',
    bgUser: '#ede9fe',
  },
  {
    id: 'snow',
    mode: 'light',
    label: 'Snow',
    swatch: '#ffffff',
    canvas: '#ffffff',
    sidebar: '#f6f7f9',
    surface: '#f9fafb',
    elevated: '#eef0f4',
    border: '#e4e7ec',
    borderStrong: '#cbd2dc',
    textPrimary: '#101828',
    textSecondary: '#475467',
    textMuted: '#738096',
    bgCode: '#f2f4f7',
    bgUser: '#eef2ff',
  },
  {
    id: 'sand',
    mode: 'light',
    label: 'Warm Light',
    swatch: '#f6f3ee',
    canvas: '#faf8f5',
    sidebar: '#f2eee8',
    surface: '#ffffff',
    elevated: '#ebe5dc',
    border: '#e2dbd0',
    borderStrong: '#cabfae',
    textPrimary: '#1c1917',
    textSecondary: '#57534e',
    textMuted: '#857f78',
    bgCode: '#f4f0ea',
    bgUser: '#f3ece4',
  },
];

export const DEFAULT_DESIGN_THEME: DesignSystemTheme = {
  mode: 'dark',
  surface: 'obsidian',
  radius: 10,
  density: 'default',
  fadeIntensity: 'medium',
};

const STORAGE_KEY = 'vibeness:design-system:v2';

export function loadDesignTheme(): DesignSystemTheme {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_DESIGN_THEME;
    const parsed = JSON.parse(raw) as Partial<DesignSystemTheme>;
    const mode: ThemeMode = parsed.mode === 'light' ? 'light' : 'dark';
    const validSurface = SURFACE_PRESETS.find((p) => p.id === parsed.surface && p.mode === mode);
    const defaultSurface = mode === 'light' ? 'paper' : 'obsidian';
    return {
      mode,
      surface: validSurface ? validSurface.id : defaultSurface,
      radius:
        typeof parsed.radius === 'number' && Number.isFinite(parsed.radius)
          ? Math.max(0, Math.min(18, Math.round(parsed.radius)))
          : DEFAULT_DESIGN_THEME.radius,
      density:
        parsed.density === 'compact' || parsed.density === 'default' || parsed.density === 'comfortable'
          ? parsed.density
          : DEFAULT_DESIGN_THEME.density,
      fadeIntensity:
        parsed.fadeIntensity === 'subtle' ||
        parsed.fadeIntensity === 'medium' ||
        parsed.fadeIntensity === 'crisp'
          ? parsed.fadeIntensity
          : DEFAULT_DESIGN_THEME.fadeIntensity,
    };
  } catch {
    return DEFAULT_DESIGN_THEME;
  }
}

export function saveDesignTheme(theme: DesignSystemTheme): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(theme));
  } catch {
    // ignore storage errors
  }
}

export function applyProfileAccent(color: string): void {
  if (typeof document === 'undefined' || !color) return;
  document.documentElement.style.setProperty('--accent', color);
}

export function applyDesignTheme(theme: DesignSystemTheme): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const preset =
    SURFACE_PRESETS.find((p) => p.id === theme.surface && p.mode === theme.mode) ??
    SURFACE_PRESETS.find((p) => p.mode === theme.mode) ??
    SURFACE_PRESETS[0];

  root.dataset.theme = theme.mode;
  root.style.colorScheme = theme.mode;

  root.style.setProperty('--bg-canvas', preset.canvas);
  root.style.setProperty('--bg-sidebar', preset.sidebar);
  root.style.setProperty('--bg-surface', preset.surface);
  root.style.setProperty('--bg-elevated', preset.elevated);
  root.style.setProperty('--border', preset.border);
  root.style.setProperty('--border-strong', preset.borderStrong);
  root.style.setProperty('--text-primary', preset.textPrimary);
  root.style.setProperty('--text-secondary', preset.textSecondary);
  root.style.setProperty('--text-muted', preset.textMuted);
  root.style.setProperty('--bg-code', preset.bgCode);
  root.style.setProperty('--bg-user', preset.bgUser);

  root.style.setProperty('--vn-radius', `${theme.radius}px`);
  root.style.setProperty('--vn-radius-sm', `${Math.max(4, theme.radius - 3)}px`);
  root.style.setProperty('--vn-radius-lg', `${Math.min(22, theme.radius + 4)}px`);

  // Real density tokens that visibly adjust padding, gaps, control heights & font sizing
  const densityMap = {
    compact: { pad: '10px', padSm: '6px', gap: '8px', ctrlH: '26px', ctrlSm: '23px', font: '12px' },
    default: { pad: '16px', padSm: '10px', gap: '12px', ctrlH: '32px', ctrlSm: '27px', font: '13px' },
    comfortable: { pad: '22px', padSm: '14px', gap: '16px', ctrlH: '38px', ctrlSm: '32px', font: '14px' },
  }[theme.density];

  root.dataset.vnDensity = theme.density;
  root.style.setProperty('--vn-pad', densityMap.pad);
  root.style.setProperty('--vn-pad-sm', densityMap.padSm);
  root.style.setProperty('--vn-gap', densityMap.gap);
  root.style.setProperty('--vn-ctrl-h', densityMap.ctrlH);
  root.style.setProperty('--vn-ctrl-sm', densityMap.ctrlSm);
  root.style.setProperty('--vn-font-base', densityMap.font);

  const fadeAlpha =
    theme.fadeIntensity === 'subtle' ? '0.45' : theme.fadeIntensity === 'crisp' ? '1' : '0.82';
  root.style.setProperty('--vn-fade-opacity', fadeAlpha);
}
