/** The halves of a feature, built. */
export interface Built {
  /** Of everything that came out: a change in an imported file counts, too. */
  hash: string;
  /** File names in `dir`. */
  dir: string;
  core?: string;
  ui?: string;
  css?: string;
}

/** What `@vibeness/…` and `@features/…` stand for. */
export interface Aliases {
  sdk: { core: string; window: string };
  /** The folder of a feature, to find its `api.ts`. */
  feature(id: string): string | null;
}

/** Turns the folder of a feature into files to run. Bun does it in the desktop, Vite in a dev server. */
export type Build = (folder: string, aliases: Aliases) => Promise<{ core?: string; ui?: string; css?: string }>;

/** Exist once in a window: React has to, the design system and the icons would be in every feature otherwise. */
export const REACT = ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/client'];
export const SHARED = [...REACT, '@vibeness/ui', 'lucide-react'];

export function resolveAlias(name: string, aliases: Aliases): string | null {
  if (name === '@vibeness/sdk') return aliases.sdk.core;
  if (name === '@vibeness/sdk/window') return aliases.sdk.window;
  const id = /^@features\/([\w-]+)$/.exec(name)?.[1];
  if (!id) return null;
  const folder = aliases.feature(id);
  if (!folder) throw new Error(`There is no feature ${id}`);
  return `${folder}/api.ts`;
}
