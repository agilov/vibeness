const partsOf = (version: string) => {
  const [, numbers, before] = /^(\d+(?:\.\d+){0,2})(?:-([\w.-]+))?(?:\+.*)?$/.exec(version) ?? [];
  return numbers ? { numbers: [...numbers.split('.'), '0', '0'].slice(0, 3), before: before?.split('.') ?? null } : null;
};

export const isVersion = (version: string): boolean => partsOf(version) !== null;

function inOrder(a: string[], b: string[]): number {
  for (const [i, x] of a.entries()) {
    const y = b[i];
    if (y === undefined) return 1;
    const [n, m] = [x, y].map((part) => /^\d+$/.test(part));
    const order = n && m ? Number(x) - Number(y) : n !== m ? (n ? -1 : 1) : x < y ? -1 : x > y ? 1 : 0;
    if (order !== 0) return order;
  }
  return a.length - b.length;
}

/** By the rules of semver. What is no version, such as `dev-3`, is neither newer nor older. */
export function isNewer(version: string, than: string): boolean {
  const [a, b] = [partsOf(version), partsOf(than)];
  if (!a || !b) return false;
  const order = inOrder(a.numbers, b.numbers);
  if (order !== 0) return order > 0;
  if (!a.before || !b.before) return !a.before && b.before !== null;
  return inOrder(a.before, b.before) > 0;
}
