import type { ComponentType } from 'react';
import { point, type WindowApi } from '@vibeness/sdk/window';

/** Where a card is besides the deck: behind a button beside it, right above the message, or in the menu behind the plus. */
export type CardPlace = 'chip' | 'above' | 'menu';

/** A tool on the deck of Web DevTools. */
export const Card = point.map<{
  title: string;
  /** One line about what it is for. */
  about?: string;
  icon?: ComponentType<{ size?: number }>;
  render: ComponentType;
  /** Where it is until the user has chosen. Without it, only on the deck. */
  place?: CardPlace;
  /** The title where there is little room. */
  short?: string;
  /** A state that the user should not forget: its button stands out. */
  warns?: boolean;
  /** What a click in the menu does. Without it, the deck opens at the card. */
  run?(): void;
}>('panel.card');

/** Over the chat, such as the deck. Each draws nothing while it is closed. */
export const Over = point.list<ComponentType>('panel.over');

export interface Logged {
  feature: string;
  /** What was done, in a few words. */
  what: string;
  detail?: unknown;
  error?: string;
}
/** Whoever keeps account of what tools do. */
export const Log = point.one<(entry: Logged) => void>('panel.log');
/** Something a tool did in the page, so that the agent can read of it. Actions of its half in the core are told by themselves. */
export const log = (v: WindowApi, what: string, detail?: unknown): void => v.read(Log).get()?.value({ feature: v.id, what, detail });
