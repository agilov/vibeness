import type { Offer, Releases } from '@vibeness/sdk';

/** What the page shows. */
export interface Now {
  doing: 'checking' | 'loading' | 'changing' | null;
  /** Of the download, in percent; null when nobody has said how much there is. */
  part: number | null;
  error: string | null;
  /** What the server had the last time, if it is newer. */
  offer: Offer | null;
  /** When the server has answered last. */
  checkedAt: number | null;
  /** Null until the program has said it, or when there is none. */
  releases: Releases | null;
}
