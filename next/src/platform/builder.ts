import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import type { Setting } from '../base/profiles.ts';

/** The halves of a feature, built. */
export interface Built {
  /** Of what went in and what came out: the same feature built for another SDK is another one. */
  hash: string;
  /** Of what went in. This is what the user approves, so it is the same in every release. */
  source: string;
  /** Who may use this version. */
  clients: string[];
  settings: Setting[];
  /** Whether its core half also works on other computers. Not there in a build from before. */
  hosts?: 'there' | 'both' | null;
  dir: string;
  /** File names in `dir`. */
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
export type Build = (folder: string, aliases: Aliases) => Promise<Output>;

export interface Output {
  core?: string;
  ui?: string;
  css?: string;
  /** Hashes of all files that were used, by name. The SDK is not among them. */
  sources: Record<string, string>;
}

export const hashOf = (...parts: Array<string | undefined>): string => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(`${part === undefined ? -1 : Buffer.byteLength(part)}:${part ?? ''}`);
  return hash.digest('hex').slice(0, 32);
};

/**
 * Hands files to a build and keeps account of them. The build gets the very text that was counted, so nobody can
 * change a file in between. A file from outside the feature is refused: nobody would notice that it changes.
 */
export class Sources {
  readonly files: Record<string, string> = {};
  private readonly roots: Array<{ name: string; folder: string }>;
  private readonly sdk: string[];

  constructor(folder: string, private readonly aliases: Aliases) {
    this.roots = [{ name: '', folder: realpathSync(folder) }];
    this.sdk = Object.values(aliases.sdk).map((file) => realpathSync(file));
    // They say how the others are read.
    for (const name of ['package.json', 'tsconfig.json']) if (existsSync(path.join(folder, name))) this.read(path.join(folder, name));
  }

  resolve(name: string): string | null {
    const found = resolveAlias(name, this.aliases);
    const id = /^@features\/([\w-]+)$/.exec(name)?.[1];
    if (found && id) this.roots.push({ name: `@features/${id}/`, folder: realpathSync(path.dirname(found)) });
    return found;
  }

  read(file: string): string {
    const real = realpathSync(file);
    const text = readFileSync(real, 'utf8');
    if (this.sdk.includes(real)) return text;
    const root = this.roots.find((r) => real.startsWith(r.folder + path.sep));
    if (!root) throw new Error(`${path.basename(file)} is outside of the feature`);
    this.files[root.name + path.relative(root.folder, real).replaceAll(path.sep, '/')] = hashOf(text);
    return text;
  }
}

/** Files that a build reads as text. */
export const TEXT = /\.(?:[cm]?[jt]sx?|json|css)$/;

/** Exist once in a window: React has to, the design system and the icons would be in every feature otherwise. */
export const REACT = ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/client'];
export const SHARED = [...REACT, '@vibeness/ui', '@vibeness/markdown', '@vibeness/terminal', 'lucide-react'];

function resolveAlias(name: string, aliases: Aliases): string | null {
  if (name === '@vibeness/sdk') return aliases.sdk.core;
  if (name === '@vibeness/sdk/window') return aliases.sdk.window;
  const id = /^@features\/([\w-]+)$/.exec(name)?.[1];
  if (!id) return null;
  const folder = aliases.feature(id);
  if (!folder) throw new Error(`There is no feature ${id}`);
  return `${folder}/api.ts`;
}
