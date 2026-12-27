import { point } from '@vibeness/sdk';

export interface Found {
  title: string;
  detail: string;
  /** Opens this chat. */
  chat?: string;
}
/** Lives in the core. The query comes in lower case. */
export const SearchSource = point.list<(query: string) => Found[] | Promise<Found[]>>('search.source');
