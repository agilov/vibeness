import { ShieldAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { Ask, Chat } from '@vibeness/sdk/window/internal';

const asText = (input: unknown) => (input === undefined || input === null ? '' : typeof input === 'string' ? input : JSON.stringify(input, null, 2));

/** What the agent asks for, and what the user can say. */
export function AskCard({ ask, chat, onAnswer }: { ask: Ask; chat: Chat; onAnswer(option: string): void }) {
  const by = chat.subagents.find((a) => a.id === ask.of);
  const input = asText(ask.input);
  return (
    <div className="dt-perm-card" role="group" aria-label={ask.title}>
      <div className="dt-perm-header">
        <ShieldAlert size={15} className="dt-perm-icon" />
        <span className="dt-perm-title">{by && `Subagent ${by.number} (${by.title}) · `}{ask.title}</span>
        {ask.kind && <span className="dt-perm-kind">{ask.kind}</span>}
      </div>
      {input && <pre className="dt-perm-pre"><code>{input}</code></pre>}
      <div className="dt-perm-actions">
        {ask.options.map((o) => (
          <button key={o.id} type="button" className="dt-perm-btn" data-variant={o.kind?.startsWith('allow') ? 'allow' : o.kind?.startsWith('reject') ? 'reject' : 'neutral'} onClick={() => onAnswer(o.id)}>
            {o.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** On a page, every script could press a button. So the question is in a frame that belongs to the core. */
export function AskFrame({ at, chat }: { at: string; chat: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const onMessage = ({ source, data }: MessageEvent) => {
      if (source === frame.current?.contentWindow && typeof data?.vibeness?.askHeight === 'number') setHeight(data.vibeness.askHeight);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  return <iframe ref={frame} title="Permission" src={`${at}?chat=${encodeURIComponent(chat)}`} style={{ height }} />;
}
