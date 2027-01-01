/** One of the chats on screen, for whatever is drawn in it. */
import { createContext, useContext, type Context } from 'react';
import type { AgentInfo } from '../base/core.ts';
import type { Cell, Readable } from '../kernel/cell.ts';
import type { Draft } from './types.ts';

/**
 * A place for a chat. Most windows have one; with two, one of them has the focus, and that is the chat of `v.app`. Panels, shortcuts and whatever
 * stands outside go by `v.app`; what is drawn inside goes by this.
 */
export interface Pane {
  readonly id: string;
  /** Null for the next new one. Known before the chat itself has arrived. */
  chat: Readable<string | null>;
  draft: Cell<Draft>;
  /** The host of its chat, or of the next one. */
  here: Readable<string | null>;
  /** Those of that host. */
  agents: Readable<AgentInfo[]>;
  isFocused: Readable<boolean>;
}

/** Every feature is built with a copy of this file, so it is kept once for all copies. */
const context = ((globalThis as any)[Symbol.for('vibeness.pane')] ??= createContext<Pane | null>(null)) as Context<Pane | null>;
export const InPane = context.Provider;
/** Outside of any, such as on a web page, that of the whole window. */
export const usePane = (v: { app: { pane: Pane } }): Pane => useContext(context) ?? v.app.pane;
