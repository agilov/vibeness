/**
 * The part of the repository a task may change: folders, files or patterns such as `src/**\/*.css`. An empty scope means
 * all of it. A scope is an agreement, not a wall: the wall is the working copy. Used by both halves, so nothing of Node.
 */
export type Scope = string[];

const MOST = 100;

/** Cleans up what people and agents write; throws on what lies outside the repository. */
export function parseScope(raw: unknown): Scope {
  // A comma within braces belongs to the pattern.
  const written = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(/[\n,](?![^{}\n]*\})/) : [];
  const entries = written.map((entry) => String(entry).trim().replaceAll('\\', '/')).filter(Boolean).map(clean);
  if (entries.length > MOST) throw new Error(`A scope has at most ${MOST} entries`);
  // Everything together with something is everything.
  return entries.some((e) => e === '' || e === '**' || e === '*') ? [] : [...new Set(entries)];
}

function clean(entry: string): string {
  if (/^(\/|[a-z]:)/i.test(entry)) throw new Error(`Scope is relative to the repository: ${entry}`);
  if (entry.length > 300) throw new Error('This is too long for a scope');
  const parts: string[] = [];
  for (const part of entry.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') parts.push(part);
    else if (parts.pop() === undefined) throw new Error(`Scope lies outside the repository: ${entry}`);
  }
  if (parts.length > 1 && /^\*{1,2}$/.test(parts.at(-1)!)) parts.pop();
  alternatives(parts.join('/'));
  return parts.join('/');
}

const isPattern = (entry: string) => /[*?[{]/.test(entry);
const extension = (entry: string) => /[^/]\.([^./]+)$/.exec(entry)?.[1] ?? '';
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
      const [rx, ry] = [rootOf(x), rootOf(y)];
      if (!contains(rx, ry) && !contains(ry, rx)) return false;
      // Two patterns in the same place with different endings, such as *.css and *.ts, do not meet.
      const [ex, ey] = [extension(x), extension(y)];
      return !(isPattern(x) && isPattern(y) && ex && ey && !isPattern(ex) && !isPattern(ey) && ex !== ey);
    }),
  );
}

export const isInScope = (file: string, scope: Scope): boolean =>
  // Folders may be called `[id]`, so what looks like a pattern can be a name.
  scope.length === 0 || scope.some((entry) => contains(entry, file) || (isPattern(entry) && matches(entry, file)));

/** A pattern without an ending may be one for folders: then it stands for all that is in them. */
function matches(pattern: string, file: string): boolean {
  const parts = file.split('/');
  const lengths = extension(pattern) ? [parts.length] : parts.map((_, i) => i + 1);
  return alternatives(pattern).some((one) => lengths.some((n) => fits(parts.slice(0, n), one.split('/'), (p) => p === '**', fitsName)));
}

/** `{a,b}` written out. */
function alternatives(pattern: string): string[] {
  let all = [pattern];
  for (;;) {
    const next = all.flatMap((one) => {
      const braces = /\{([^{}]*)\}/.exec(one);
      return braces ? braces[1]!.split(',').map((choice) => one.slice(0, braces.index) + choice + one.slice(braces.index + braces[0].length)) : [one];
    });
    if (next.length > MOST) throw new Error(`The pattern ${pattern} has too many alternatives`);
    if (next.every((one, i) => one === all[i])) return all;
    all = next;
  }
}

const NAME = /\*+|\?|\[[^\]]+\]|[\s\S]/g;
const fitsName = (pattern: string, name: string): boolean =>
  fits([...name], pattern.match(NAME) ?? [], (p) => p[0] === '*', (p, char) => {
    if (p === '?') return true;
    if (p.length < 3) return p === char;
    const [, not, set] = /^\[([!^]?)([\s\S]+)\]$/.exec(p)!;
    let found = false;
    for (let i = 0; i < set!.length; i++) {
      const isRange = set![i + 1] === '-' && i + 2 < set!.length;
      if (isRange ? set![i]! <= char && char <= set![i + 2]! : set![i] === char) found = true;
      if (isRange) i += 2;
    }
    return found !== Boolean(not);
  });

/** Not with a regular expression: agents write the patterns, and some would take one for ever. */
function fits(items: string[], pattern: string[], isAny: (p: string) => boolean, is: (p: string, item: string) => boolean): boolean {
  let [at, next, any, from] = [0, 0, -1, 0];
  while (at < items.length) {
    const p = pattern[next];
    if (p !== undefined && isAny(p)) [any, from, next] = [next, at, next + 1];
    else if (p !== undefined && is(p, items[at]!)) [at, next] = [at + 1, next + 1];
    else if (any !== -1) [from, at, next] = [from + 1, from + 1, any + 1];
    else return false;
  }
  return pattern.slice(next).every(isAny);
}
