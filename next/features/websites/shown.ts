import type { Chat, RelayMessage } from '@vibeness/sdk';
import { statusOf, wordsOf } from '@vibeness/sdk';

type ChatState = Extract<RelayMessage, { t: 'guest_state' }>['state'];
export type SiteMessage = ChatState['messages'][number];
const STATUS = { idle: 'idle', working: 'running', asks: 'waiting_approval', failed: 'error', broken: 'error' } as const;

/** A chat in the words of the protocol, from what the base lets a website see of it. */
export function shownTo(chat: Chat): Pick<ChatState, 'status' | 'messages'> {
  return {
    status: STATUS[statusOf(chat)],
    messages: chat.messages.map((m, i): SiteMessage => {
      if (m.role === 'user') return { id: m.id, role: 'user', status: 'complete', parts: [{ type: 'text', text: wordsOf(m) }] };
      const isOver = m.doneAt !== undefined || m.error !== undefined || !chat.run?.working || i < chat.messages.length - 1;
      return {
        id: m.id,
        role: 'assistant',
        status: m.error !== undefined ? 'error' : isOver ? 'complete' : 'running',
        parts: m.parts.flatMap((p): SiteMessage['parts'] => {
          if (p.type === 'text') return [{ type: 'text', text: p.text }];
          if (p.type !== 'tool') return [];
          return [{ type: 'tool', kind: p.kind ?? 'other', status: p.status === 'completed' ? 'complete' : p.status === 'failed' || isOver ? 'error' : 'running' }];
        }),
      };
    }),
  };
}
