import { point } from '@vibeness/sdk';

export interface Found {
  title: string;
  detail: string;
  /** Opens this chat. */
  chat?: string;
  /** At this message, counted from 1. */
  message?: number;
}
/** Lives in the core, for what is not a chat. The query comes in lower case; what belongs to a profile is found only there. */
export const SearchSource = point.list<(query: string, profile: string) => Found[] | Promise<Found[]>>('search.source');
