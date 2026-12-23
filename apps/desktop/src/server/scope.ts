import path from 'node:path';

/**
 * The part of the repository a task may change: folders, files or patterns such as `src/**\/*.css`.
 * An empty scope means all of it. A scope is an agreement, not a wall: the wall is the working copy.
 */
export type Scope = string[];

/** Cleans up what people and agents write; throws on what lies outside the repository. */
export function parseScope(raw: unknown): Scope {
  const entries = (Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\n,]/) : [])
    .map((entry) => String(entry).trim().replaceAll('\\', '/'))
    .filter(Boolean)
    .map((entry) => {
      if (path.posix.isAbsolute(entry)) throw new Error(`Scope is relative to the repository: ${entry}`);
      const clean = path.posix.normalize(entry).replace(/(\/\*{1,2})?\/*$/, '');
      if (clean.startsWith('..')) throw new Error(`Scope lies outside the repository: ${entry}`);
      return clean;
    });
  // Everything together with something is everything.
  return entries.some((e) => e === '.' || e === '' || e === '**' || e === '*') ? [] : [...new Set(entries)];
}

const isPattern = (entry: string) => /[*?[{]/.test(entry);
/** The folder below which everything that matches a pattern must be. */
const rootOf = (entry: string) => {
  const parts = entry.split('/');
  const first = parts.findIndex(isPattern);
  return first === -1 ? entry : parts.slice(0, first).join('/');
};
const contains = (outer: string, inner: string) => outer === '' || inner === outer || inner.startsWith(`${outer}/`);

/** Whether two tasks could change the same file. For patterns it may say yes too often, never too rarely. */
export function overlaps(a: Scope, b: Scope): boolean {
  if (a.length === 0 || b.length === 0) return true;
  return a.some((x) =>
    b.some((y) => {
      if (isPattern(x) && !isPattern(y) && new Bun.Glob(x).match(y)) return true;
      if (isPattern(y) && !isPattern(x) && new Bun.Glob(y).match(x)) return true;
      const [rx, ry] = [rootOf(x), rootOf(y)];
      if (!contains(rx, ry) && !contains(ry, rx)) return false;
      // Two patterns in the same place with different endings, such as *.css and *.ts, do not meet.
      const [ex, ey] = [path.posix.extname(x), path.posix.extname(y)];
      return !(isPattern(x) && isPattern(y) && ex && ey && !isPattern(ex.slice(1)) && !isPattern(ey.slice(1)) && ex !== ey);
    }),
  );
}

export function isInScope(file: string, scope: Scope): boolean {
  return scope.length === 0 || scope.some((entry) => (isPattern(entry) ? new Bun.Glob(entry).match(file) : contains(entry, file)));
}
