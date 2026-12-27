import { Button } from '@vibeness/ui';
import { Fragment, memo, useEffect, useRef } from 'react';
import { All, feature, Feed, useLive, type Chat, type Message, type Part } from '@vibeness/sdk/window';
import { MessageFooter } from './api.ts';
import './feed.css';

export default feature((v) => {
  function PartView({ part }: { part: Part }) {
    if (part.type === 'tool')
      return (
        <details className="feed-tool">
          <summary>
            {part.title} <em>{part.status}</em>
          </summary>
          {part.output && <pre>{part.output}</pre>}
        </details>
      );
    return <p className={part.type === 'thought' ? 'feed-thought' : undefined}>{part.text}</p>;
  }

  const MessageView = memo(function MessageView({ chat, message, waits }: { chat: Chat; message: Message; waits: boolean }) {
    const footers = useLive(v.read(MessageFooter));
    return (
      <article data-role={message.role} data-waits={waits}>
        {message.parts.map((part, i) => (
          <PartView key={i} part={part} />
        ))}
        {message.error && <p role="alert" className="feed-error">{message.error}</p>}
        <All entries={footers} props={{ chat, message }} />
      </article>
    );
  }, (a, b) => a.message === b.message && a.waits === b.waits);

  function View({ chat }: { chat: Chat }) {
    const guest = useLive(v.base.client).kind === 'guest';
    const end = useRef<HTMLDivElement>(null);
    useEffect(() => {
      end.current?.scrollIntoView({ block: 'end' });
    }, [chat]);
    return (
      <div className="feed" role="log" aria-label="Messages">
        <div className="feed-column">
          {chat.messages.map((m) => (
            <Fragment key={m.id}>
              {m.anew && <p className="feed-anew">The agent has started anew and does not know what was said before.</p>}
              <MessageView chat={chat} message={m} waits={chat.waiting.includes(m.id)} />
            </Fragment>
          ))}
          {chat.asks.map((ask) => (
            <div key={ask.rpc} className="feed-ask" role="group" aria-label={ask.title}>
              <b>{ask.title}</b>
              {guest && <span>The owner has to answer.</span>}
              {!guest && ask.options.map((o) => (
                <Button key={o.id} size="sm" variant={o.kind?.startsWith('allow') ? 'primary' : 'outline'} onClick={() => void v.base.call('chats.answer', { chat: chat.id, rpc: ask.rpc, option: o.id })}>
                  {o.name}
                </Button>
              ))}
            </div>
          ))}
          <div ref={end} />
        </div>
      </div>
    );
  }
  v.add(Feed, View);
});
