import type { CardPlace } from '@vibeness/sdk/window/internal';

/** What the user has arranged, by the keys of the cards. */
export interface Look {
  order: string[];
  /** `none`: only on the deck, whatever the card says. */
  places: Record<string, CardPlace | 'none'>;
}
