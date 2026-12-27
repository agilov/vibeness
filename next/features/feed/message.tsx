import { Markdown } from '@vibeness/markdown';
import { memo } from 'react';
import type { FileRef, Message, Part } from '@vibeness/sdk/window';
import { Activity, Dots, Plan, Thought } from './activity.tsx';
import type { ToolCall } from './api.ts';
import type { Picture } from './lightbox.tsx';
import { ToolCard } from './tool.tsx';

export interface Looks {
  doing(call: ToolCall): string;
  bodyOf(call: ToolCall): Parameters<typeof ToolCard>[0]['Body'];
}

export interface MessageProps {
  message: Message;
  waits: boolean;
  /** The agent is at it. */
  going: boolean;
  looks: Looks;
  addressOf(file: FileRef): string;
  onOpenPicture(picture: Picture): void;
  onOpenSubagent(id: string): void;
}

/** What is said stays apart; thoughts and tools between are one line. */
function inGroups(parts: Part[]): Array<{ at: number; parts: Part[] }> {
  const groups: Array<{ at: number; parts: Part[] }> = [];
  parts.forEach((part, at) => {
    if (part.type === 'text' && !part.text.trim()) return;
    const last = groups.at(-1);
    if (part.type !== 'text' && last && last.parts[0]!.type !== 'text') last.parts.push(part);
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

export const Busy = ({ text }: { text: string }) => (
  <div className="dt-activity-standalone"><Dots /><span>{text}</span></div>
);

function UserMessage({ message, waits, addressOf, onOpenPicture }: MessageProps) {
  const text = message.parts.map((p) => (p.type === 'text' ? p.text : '')).join('');
  return (
    <article className="dt-msg dt-msg-user" data-role="user" data-waits={waits}>
      {message.files && (
        <div className="feed-files">
          {message.files.map((file) => (
            <button key={file.id} type="button" className="dt-msg-inline-chip dt-inline-file-chip dt-image-chip" title={file.name} onClick={() => onOpenPicture({ src: addressOf(file), name: file.name })}>
              <img className="dt-inline-file-thumb" src={addressOf(file)} alt="" />
              <span>{file.name}</span>
            </button>
          ))}
        </div>
      )}
      <div className="dt-msg-bubble dt-msg-bubble-user">{text}</div>
    </article>
  );
}

function AgentMessage({ message, going, looks, onOpenSubagent }: MessageProps) {
  const groups = inGroups(message.parts);
  return (
    <article className="dt-msg dt-msg-assistant" data-role="agent">
      <div className="dt-msg-assistant-body">
        {message.plan && <Plan entries={message.plan} going={going} />}
        {groups.map(({ at, parts }, i) =>
          parts[0]!.type === 'text' ? (
            <Markdown key={at} text={parts[0]!.text} />
          ) : (
            <Activity key={at} parts={parts} going={going && i === groups.length - 1} from={message.at} to={message.doneAt} doing={looks.doing}>
              {() => parts.map((part, n) => (part.type === 'tool' ? <ToolCard key={part.id} call={part} going={going} Body={looks.bodyOf(part)} onOpenSubagent={onOpenSubagent} /> : <Thought key={n} text={part.text} />))}
            </Activity>
          ),
        )}
        {message.error && <div role="alert" className="dt-error-banner" data-kind={limitOf(message.error)}>{message.error}</div>}
        {going && groups.length === 0 && !message.plan && <Busy text="Thinking…" />}
      </div>
    </article>
  );
}

/** Only what has changed is drawn again: in a long chat that is one message of hundreds. */
export const MessageView = memo((props: MessageProps) => (props.message.role === 'user' ? <UserMessage {...props} /> : <AgentMessage {...props} />));
