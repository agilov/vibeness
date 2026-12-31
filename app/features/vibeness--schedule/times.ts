/** When work begins. Times of the day are those of the computer that does it. */
export type When =
  | { kind: 'once'; at: number }
  /** `days`: 0 is Sunday. */
  | { kind: 'days'; time: string; days: number[] }
  | { kind: 'every'; minutes: number };

export interface Plan {
  id: string;
  title: string;
  text: string;
  folder: string;
  agent: string | null;
  /** It goes on in this chat. Null: each time in a new one. */
  chat: string | null;
  when: When;
  on: boolean;
  /** Null: never again. */
  next: number | null;
  last: { at: number; chat: string | null; error?: string } | null;
}

export const LEAST_MINUTES = 5;
const MINUTE = 60_000;
/** Whoever opens the computer after that does not want what was meant for the morning. */
export const LATE_MS = 6 * 60 * MINUTE;

/** What makes no sense, or null. */
export function wrongWith(when: When, now: number): string | null {
  if (when?.kind === 'once') return Number.isFinite(when.at) && when.at > now ? null : 'This time is over';
  if (when?.kind === 'every') return Number.isInteger(when.minutes) && when.minutes >= LEAST_MINUTES && when.minutes <= 7 * 24 * 60 ? null : `Between ${LEAST_MINUTES} minutes and a week`;
  if (when?.kind !== 'days' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(when.time)) return 'Say at what time';
  return Array.isArray(when.days) && when.days.length > 0 && when.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6) ? null : 'Choose a day';
}

/** The first time after `now`. */
export function nextOf(when: When, now: number): number | null {
  if (when.kind === 'once') return when.at > now ? when.at : null;
  if (when.kind === 'every') return now + when.minutes * MINUTE;
  const [hours, minutes] = when.time.split(':').map(Number) as [number, number];
  for (let day = 0; day <= 7; day++) {
    // By the calendar, and not by 24 hours: a night in spring has only 23.
    const at = new Date(now);
    at.setDate(at.getDate() + day);
    at.setHours(hours, minutes, 0, 0);
    if (at.getTime() > now && when.days.includes(at.getDay())) return at.getTime();
  }
  return null;
}

const NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function inWords(when: When): string {
  if (when.kind === 'once') return new Date(when.at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  if (when.kind === 'every') return when.minutes % 60 === 0 ? (when.minutes === 60 ? 'Every hour' : `Every ${when.minutes / 60} hours`) : `Every ${when.minutes} minutes`;
  const days = [...new Set(when.days)].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  const which = days.length === 7 ? 'Every day' : days.join() === '1,2,3,4,5' ? 'On weekdays' : days.join() === '6,0' ? 'At weekends' : days.map((d) => (days.length === 1 ? `Every ${NAMES[d]}` : NAMES[d]!.slice(0, 3))).join(', ');
  return `${which} at ${when.time}`;
}
