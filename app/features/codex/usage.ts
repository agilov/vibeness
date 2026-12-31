/** As `/status` of Codex has it. */
export interface Window {
  /** Percent. */
  used: number;
  minutes: number;
  resetsAt: number | null;
}
export interface Usage {
  plan: string | null;
  /** The first has no name and is the usual one; some models have their own. */
  limits: Array<{ name: string | null; windows: Window[] }>;
  credits: string | null;
}

export const periodOf = ({ minutes }: Window): string => (minutes === 10_080 ? 'week' : minutes % 1_440 === 0 ? `${minutes / 1_440} days` : `${Math.round(minutes / 60)} hours`);

/** For another agent, which decides whom it gives work. */
export const inWords = ({ limits, credits }: Usage): string =>
  [
    ...limits.flatMap(({ name, windows }) => windows.map((w) => `${name ? `${name}, ` : ''}${periodOf(w)}: ${100 - w.used}% left${w.used > 0 && w.resetsAt ? ` until ${new Date(w.resetsAt).toISOString().slice(0, 16)}Z` : ''}`)),
    ...(credits ? [`credits: ${credits}`] : []),
  ].join(', ');
