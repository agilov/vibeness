/** As `agy usage` has it: models share a limit in groups, also those of other makers. */
export interface Group {
  name: string;
  models: string[];
  buckets: Array<{ window: string; /** Percent. */ left: number; resetsAt: string | null }>;
}

export const periodOf = (window: string): string => (window === 'weekly' ? 'week' : window.replace(/^(\d+)h$/, '$1 hours'));

/** For another agent, which decides whom it gives work. */
export const inWords = (groups: Group[]): string =>
  groups.map(({ name, buckets }) => `${name}: ${buckets.map((b) => `${periodOf(b.window)} ${b.left}% left${b.left < 100 && b.resetsAt ? ` until ${b.resetsAt.slice(0, 16)}Z` : ''}`).join(' and ')}`).join(', ');
