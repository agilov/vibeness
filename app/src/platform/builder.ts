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
  /** The halves that use what is not public, and get it. They may stop working with the next version. */
  internal?: Array<'core' | 'window'>;
  /** The same for what is being tried. */
  preview?: boolean;
  /** File names in `dir`. */
  core?: string;
  ui?: string;
  css?: string;
}

/** What `@vibeness/…` and `@features/…` stand for. */
export interface Aliases {
  /** The folder with the files of `DOORS`. */
  sdk: string;
  /** The folder of a feature, to find its `api.ts`. */
  feature(id: string): string | null;
  /** The project that the feature is for, if it may use its code and its packages, as `@project/…` or by any other way. */
  project?: string;
}

/** With a failed build: what it had read until then. Somebody may mend it there. */
export type FailedBuild = Error & { sources?: Record<string, string> };
export const PROJECT = '@project/';

/** The doors of the SDK, each with its file. Only the first two hold for ever, see docs/HUB.md. */
export const DOORS: Record<string, string> = {
  '@vibeness/sdk': 'core',
  '@vibeness/sdk/window': 'window',
  '@vibeness/sdk/window/preview': 'preview',
  '@vibeness/sdk/internal': 'internal',
  '@vibeness/sdk/window/internal': 'window-internal',
};
/** Shared by the window, and as little public as those. */
const INTERNAL = ['@vibeness/terminal'];

/** Turns the folder of a feature into files to run. Bun does it in the desktop, Vite in a dev server. */
export type Build = (folder: string, aliases: Aliases) => Promise<Output>;

export interface Output {
  core?: string;
  ui?: string;
  css?: string;
  /** Hashes of all files that were used, by name. The SDK is not among them. */
  sources: Record<string, string>;
  /** Which doors of the SDK it goes through. */
  doors: string[];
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
  readonly doors = new Set<string>();
  private readonly roots: Array<{ name: string; folder: string }>;
  private readonly sdk: string;

  constructor(private readonly folder: string, private readonly aliases: Aliases) {
    this.roots = [{ name: '', folder: realpathSync(folder) }];
    this.sdk = realpathSync(aliases.sdk) + path.sep;
    if (aliases.project) this.roots.push({ name: PROJECT, folder: realpathSync(aliases.project) }, { name: '@workspace/', folder: workspaceOf(aliases.project) });
    // They say how the others are read.
    for (const name of ['package.json', 'tsconfig.json']) if (existsSync(path.join(folder, name))) this.read(path.join(folder, name));
  }

  resolve(name: string): string | null {
    const found = resolveAlias(name, this.aliases);
    if (DOORS[name]) this.doors.add(name);
    if (INTERNAL.includes(name)) this.doors.add(`${name}/internal`);
    const id = /^@features\/([\w-]+)$/.exec(name)?.[1];
    if (found && id) this.roots.push({ name: `@features/${id}/`, folder: realpathSync(path.dirname(found)) });
    return found;
  }

  /** Of the feature itself, and not of the project around it. */
  isOwn = (file: string): boolean => file.startsWith(this.roots[0]!.folder + path.sep) || file.startsWith(path.resolve(this.folder) + path.sep);

  /** `@project/src/price`, as a path without an end that the builder has to find. */
  inProject = (name: string): string | null => (this.aliases.project && name.startsWith(PROJECT) ? path.join(this.aliases.project, name.slice(PROJECT.length)) : null);

  failed(error: unknown, message = error instanceof Error ? error.message : String(error)): FailedBuild {
    return Object.assign(new Error(message), { sources: this.files });
  }

  read(file: string): string {
    const real = realpathSync(file);
    const text = readFileSync(real, 'utf8');
    if (real.startsWith(this.sdk)) return text;
    const root = this.roots.find((r) => real.startsWith(r.folder + path.sep));
    if (!root) throw new Error(`${path.basename(file)} is outside of the feature${this.aliases.project ? ' and of the project' : ''}`);
    this.files[root.name + path.relative(root.folder, real).replaceAll(path.sep, '/')] = hashOf(text);
    return text;
  }
}

/** Packages of a monorepo, and those that all of it share, lie above the project. */
function workspaceOf(project: string): string {
  const real = realpathSync(project);
  for (let at = real; path.dirname(at) !== at; at = path.dirname(at)) if (['.git', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', 'yarn.lock', 'package-lock.json', 'bun.lock'].some((name) => existsSync(path.join(at, name)))) return at;
  return real;
}

/** The files behind the names of sources that are not in the feature, but for packages, which change only when somebody installs them. */
export const outside = (sources: Record<string, string>, project: string): string[] =>
  Object.keys(sources).flatMap((name) => {
    const [, root, rest] = /^(@project|@workspace)\/(.+)$/.exec(name) ?? [];
    return !rest || /(^|\/)node_modules\//.test(rest) ? [] : [path.join(root === '@project' ? realpathSync(project) : workspaceOf(project), rest)];
  });

/** Files that a build reads as text. */
export const TEXT = /\.(?:[cm]?[jt]sx?|json|css)$/;

/** Exist once in a window: React has to, the design system and the icons would be in every feature otherwise. */
export const REACT = ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime', 'react-dom', 'react-dom/client'];
export const SHARED = [...REACT, '@vibeness/ui', '@vibeness/markdown', '@vibeness/terminal', 'lucide-react'];
/** The project may have another version of it, with other icons. So its own code gets its own. */
export const ICONS = 'lucide-react';

function resolveAlias(name: string, aliases: Aliases): string | null {
  if (DOORS[name]) return path.join(aliases.sdk, `${DOORS[name]}.js`);
  const id = /^@features\/([\w-]+)$/.exec(name)?.[1];
  if (!id) return null;
  const folder = aliases.feature(id);
  if (!folder) throw new Error(`There is no feature ${id} with an api.ts. What can be added to in Vibeness itself is in @vibeness/sdk and @vibeness/sdk/window`);
  return `${folder}/api.ts`;
}
