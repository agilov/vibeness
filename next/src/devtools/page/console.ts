export interface Logged {
  level: string;
  text: string;
  at: number;
}

const MOST = 200;
const logged: Logged[] = [];

const wordsOf = (value: unknown): string => {
  if (value instanceof Error) return value.stack?.includes(value.message) ? value.stack : `${value.name}: ${value.message}\n${value.stack ?? ''}`;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
};
const keep = (level: string, said: unknown[]) => {
  logged.push({ level, text: said.map(wordsOf).join(' ').slice(0, 1_000), at: Date.now() });
  if (logged.length > MOST) logged.shift();
};

/** From here on, what the page says in its console is kept for the agent. */
export function listen(): void {
  for (const level of ['log', 'info', 'warn', 'error'] as const) {
    const original = console[level];
    console[level] = function (this: Console, ...said: unknown[]) {
      try {
        keep(level === 'info' ? 'log' : level, said);
      } catch {
        // Something that cannot even be written down. The page must not notice.
      }
      return original.apply(this, said);
    };
  }
  window.addEventListener('error', (e) => keep('error', [e.error ?? e.message]));
  window.addEventListener('unhandledrejection', (e) => keep('error', ['Unhandled rejection:', e.reason]));
}

export const logs = (level = 'all'): Logged[] => logged.filter((l) => level === 'all' || l.level === level);
/** Those that have come since `from`, a time or the last one there was. */
export const errorsSince = (from: number): Logged[] => logs('error').filter((l) => l.at >= from).slice(-10);
