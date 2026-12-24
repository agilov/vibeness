import { Copy, Link2 } from 'lucide-react';
import type { ThreadSummary } from '../../server/types';

const NAMES: Record<string, string> = { claude: 'Claude Code', codex: 'Codex', pi: 'Pi' };

interface ChatNoteProps {
  thread: Pick<ThreadSummary, 'copy' | 'offered'>;
  /** A message waits in the field because of the news in the original. */
  waiting: boolean;
  onUpdate: () => void;
  onKeep: () => void;
}

/** Says above the message field whose chat this is, as long as that matters. */
export function ChatNote({ thread: { copy, offered }, waiting, onUpdate, onKeep }: ChatNoteProps) {
  if (offered) {
    return (
      <div className="vn-guest-note" role="note">
        <Link2 size={13} />
        <span>Link copied. Paste it into Web DevTools, and this chat moves there.</span>
        <button type="button" onClick={onKeep}>
          Keep it here
        </button>
      </div>
    );
  }
  if (!copy || (!copy.pending && !copy.textOnly)) return null;
  const from = copy.fromDevtools ? 'Web DevTools' : (NAMES[copy.from] ?? copy.from);
  return (
    <div className="vn-guest-note" role="note">
      <Copy size={13} />
      {!copy.pending ? (
        <span>{NAMES[copy.from] ?? copy.from} cannot copy a session, so its agent knows this chat only from the text of the last messages.</span>
      ) : copy.changed ? (
        <span role={waiting ? 'alert' : undefined}>
          Copy from {from}. The original has gone on since{waiting ? ', so your message was not sent yet' : ''}.
        </span>
      ) : (
        <span>
          Copy from {from}. {copy.active
            ? 'The original was used a moment ago: both agents would work on the same files.'
            : 'What you write here does not get into the original.'}
        </span>
      )}
      {copy.pending && copy.changed && (
        <button type="button" onClick={onUpdate}>
          {waiting ? 'Update and send' : 'Update'}
        </button>
      )}
    </div>
  );
}
