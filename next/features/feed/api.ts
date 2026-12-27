import type { ComponentType } from 'react';
import { point, type Chat, type Message } from '@vibeness/sdk/window';

/** Under every message. */
export const MessageFooter = point.list<ComponentType<{ chat: Chat; message: Message }>>('feed.message-footer');
