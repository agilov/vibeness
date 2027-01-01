import { Markdown } from '@vibeness/markdown';
import { Fragment, memo, useState } from 'react';
import { CHIP, type Chip, type Message, type Part, type ToolCall } from '@vibeness/sdk/window/internal';
import { MessageActions, type ActionsProps } from './actions.tsx';
import { Activity, ASKS, Dots, Plan, Thought } from './activity.tsx';
import type { Picture } from './lightbox.tsx';
import { ToolCard } from './tool.tsx';

export interface Looks {
  doing(call: ToolCall): string;
  bodyOf(call: ToolCall): Parameters<typeof ToolCard>[0]['Body'];
}

/** How much of the work is shown: folded into one line, with the thoughts in between, or everything. */
export type View = 'folded' | 'thoughts' | 'all';

export interface MessageProps {
  message: Message;
  view: View;
  waits: boolean;
  /** The agent is at it. */
  going: boolean;
  /** It waits for the user. */
  asks: boolean;
  looks: Looks;
  /** Of a file that was sent. */
  addressOf(file: string): string;
  onOpenPicture(picture: Picture): void;
  onOpenSubagent(id: string): void;
  onFork: ActionsProps['onFork'];
  onEdit: ActionsProps['onEdit'];
  filesAfter: ActionsProps['filesAfter'];
}

/** What is said stays apart; thoughts and tools between are one line. */
function inGroups(parts: Part[], apart: boolean): Array<{ at: number; parts: Part[] }> {
  const isSaid = (part: Part) => part.type === 'text' || (apart && part.type === 'thought');
  const groups: Array<{ at: number; parts: Part[] }> = [];
  parts.forEach((part, at) => {
    if (part.type !== 'tool' && isSaid(part) && !part.text.trim()) return;
    const last = groups.at(-1);
    if (!isSaid(part) && last && !isSaid(last.parts[0]!)) last.parts.push(part);
    else groups.push({ at, parts: [part] });
  });
  return groups;
}

/** A limit is not a fault: it has another colour. */
function limitOf(error: string): 'context' | 'limit' | undefined {
  if (/context[_ -]?(length|window|limit)|too many tokens|prompt is too long|max[_ -]?tokens/i.test(error)) return 'context';
  if (/\b429\b|rate[_ -]?limit|quota|limit reached|usage[_ -]?limit|too many requests|out of credits|insufficient credits/i.test(error)) return 'limit';
  return undefined;
}

export const Busy = ({ text, asks }: { text: string; asks: boolean }) => (
  <div className="dt-activity-standalone">{!asks && <Dots />}<span>{asks ? ASKS : text}</span></div>
);

function ChipView({ chip, isOpen, onToggle, addressOf, onOpenPicture }: { chip: Chip; isOpen: boolean; onToggle(): void } & Pick<MessageProps, 'addressOf' | 'onOpenPicture'>) {
  if (chip.kind === 'path') return <span className="dt-msg-inline-chip dt-inline-mention-chip" title={chip.path}>@{chip.path.split(/[\\/]/).at(-1)}</span>;
  if (chip.kind === 'note') return <button type="button" className="dt-msg-inline-chip feed-note" title={isOpen ? 'Hide what is in it' : 'Show what is in it'} aria-expanded={isOpen} onClick={onToggle}><code>{chip.name}</code></button>;
  if (!chip.type.startsWith('image/')) return <a className="dt-msg-inline-chip dt-inline-file-chip" href={addressOf(chip.id)} target="_blank" rel="noreferrer">{chip.name}</a>;
  const src = addressOf(chip.id);
  return (
    <button type="button" className="dt-msg-inline-chip dt-inline-file-chip dt-image-chip" title={chip.name} onClick={() => onOpenPicture({ src, name: chip.name })}>
      <img className="dt-inline-file-thumb" src={src} alt="" />
      <span>{chip.name}</span>
    </button>
  );
}

function UserMessage({ message, waits, onFork, onEdit, filesAfter, addressOf, onOpenPicture }: MessageProps) {
  /** A note whose text is shown. */
  const [open, setOpen] = useState<number | null>(null);
  const opened = open === null ? undefined : message.chips?.[open];
  const pieces = message.parts.map((p) => (p.type === 'text' ? p.text : '')).join('').split(CHIP);
  return (
    <article className="dt-msg dt-msg-user" data-message={message.id} data-role="user" data-waits={waits}>
      <div className="dt-msg-bubble dt-msg-bubble-user">
        {pieces.map((piece, i) => {
          const chip = i > 0 ? message.chips?.[i - 1] : undefined;
          return <Fragment key={i}>{chip && <ChipView chip={chip} isOpen={open === i - 1} onToggle={() => setOpen(open === i - 1 ? null : i - 1)} addressOf={addressOf} onOpenPicture={onOpenPicture} />}{piece}</Fragment>;
        })}
      </div>
      {opened?.kind === 'note' && <pre className="feed-note-text">{opened.text}</pre>}
      {!waits && <MessageActions message={message} onFork={onFork} onEdit={onEdit} filesAfter={filesAfter} />}
    </article>
  );
}

function AgentMessage({ message, view, going, asks, looks, onOpenSubagent, onFork, onEdit, filesAfter }: MessageProps) {
  const groups = inGroups(message.parts, view === 'thoughts');
  return (
    <article className="dt-msg dt-msg-assistant" data-message={message.id} data-role="agent">
      <div className="dt-msg-assistant-body">
        {message.plan && <Plan entries={message.plan} going={going} />}
        {groups.map(({ at, parts }, i) =>
          parts[0]!.type === 'text' ? (
            <Markdown key={at} text={parts[0]!.text} />
          ) : view === 'thoughts' && parts[0]!.type === 'thought' ? (
            <div key={at} className="feed-thought"><Markdown text={parts[0]!.text} /></div>
          ) : (
            <Activity key={`${at} ${view}`} isOpen={view === 'all'} parts={parts} going={going && i === groups.length - 1} asks={asks} from={message.at} to={message.doneAt} doing={looks.doing}>
              {() => parts.map((part, n) => (part.type === 'tool' ? <ToolCard key={part.id} call={part} going={going} Body={looks.bodyOf(part)} isOpen={view === 'all'} onOpenSubagent={onOpenSubagent} /> : <Thought key={n} text={part.text} isOpen={view === 'all'} />))}
            </Activity>
          ),
        )}
        {message.error && <div role="alert" className="dt-error-banner" data-kind={limitOf(message.error)}>{message.error}</div>}
        {going && groups.length === 0 && !message.plan && <Busy text="Thinking…" asks={asks} />}
      </div>
      {!going && message.doneAt !== undefined && <MessageActions message={message} onFork={onFork} onEdit={onEdit} filesAfter={filesAfter} />}
    </article>
  );
}

/** Only what has changed is drawn again: in a long chat that is one message of hundreds. */
export const MessageView = memo((props: MessageProps) => (props.message.role === 'user' ? <UserMessage {...props} /> : <AgentMessage {...props} />));
