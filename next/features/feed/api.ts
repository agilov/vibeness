import type { ComponentType } from 'react';
import { point, type Chat, type Message, type Part } from '@vibeness/sdk/window';

/** Under every message. */
export const MessageFooter = point.list<ComponentType<{ chat: Chat; message: Message }>>('feed.message-footer');

export type ToolCall = Extract<Part, { type: 'tool' }>;
/** How calls of some tools look. The first one that matches is used; what it leaves out stays as usual. */
export const ToolLook = point.list<{
  match(call: ToolCall): boolean;
  /** What is being done, such as “Reading the page”. */
  label?(call: ToolCall): string;
  /** In place of input and output. */
  Body?: ComponentType<{ call: ToolCall }>;
}>('feed.tool');
