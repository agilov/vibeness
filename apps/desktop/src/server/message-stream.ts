import { diffMessage } from './message-patch.ts';
import type { ChatMessage, ServerEvent } from './types.ts';

/** Messages in the first snapshot. The interface asks for earlier ones when the user scrolls to them. */
export const TAIL = 40;
/** Fast enough to look continuous, and far fewer events than words. */
const FLUSH_MS = 40;

/**
 * Sends the events of one chat to one window: the end of the chat first, then only what changes.
 * Remembers what the window has, so every connection needs its own.
 */
export class MessageStream {
  private readonly sent = new Map<string, ChatMessage>();
  private readonly pending = new Map<string, ChatMessage>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly write: (event: ServerEvent) => void) {}

  event(event: ServerEvent): void {
    if (event.type === 'message_upsert') {
      this.pending.set(event.data.id, event.data);
      this.timer ??= setTimeout(() => this.flush(), FLUSH_MS);
      return;
    }
    // A status must not overtake the words before it.
    this.flush();
    if (event.type !== 'snapshot') return this.write(event);

    const { messages } = event.data;
    const tail = messages.slice(-TAIL);
    this.sent.clear();
    for (const message of tail) this.sent.set(message.id, message);
    this.write({ type: 'snapshot', data: { ...event.data, messages: tail, earlier: messages.length - tail.length } });
  }

  private flush(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    for (const [id, message] of this.pending) {
      const before = this.sent.get(id);
      this.sent.set(id, message);
      this.write(
        before
          ? { type: 'message_patch', data: diffMessage(before, message) }
          : { type: 'message_upsert', data: message },
      );
    }
    this.pending.clear();
  }

  close(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.pending.clear();
  }
}
