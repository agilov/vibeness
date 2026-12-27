import { Button } from '@vibeness/ui';
import { ArrowUp, Square } from 'lucide-react';
import { useState } from 'react';
import { All, Composer, feature, statusOf, useLive, type Chat } from '@vibeness/sdk/window';
import { AboveComposer, ComposerAction } from './api.ts';
import './composer.css';

export default feature((v) => {
  /** The agent that was chosen may be gone by now. */
  const beginning = () => {
    const { agent, wants } = v.app.start.get();
    if (agent !== undefined && !v.base.agents.get().some((a) => a.id === agent)) return {};
    // Nothing chosen: the profile says what new chats begin with.
    return { agent, ...(Object.keys(wants).length > 0 && { wants }) };
  };

  function View({ chat }: { chat: Chat | null }) {
    const text = useLive(v.app.draft);
    const above = useLive(v.read(AboveComposer));
    const actions = useLive(v.read(ComposerAction));
    const [error, setError] = useState<string | null>(null);
    const broken = useLive(v.base.chats).find((c) => c.id === chat?.id)?.error;

    const send = async () => {
      const message = text.trim();
      if (!message) return;
      v.app.draft.set('');
      try {
        const id = chat?.id ?? (await v.base.call<string>('chats.create', { folder: v.app.folder.get(), title: message.slice(0, 60), ...beginning() }));
        await v.base.call('chats.send', { chat: id, text: message });
        v.app.chat.set(id);
        setError(null);
      } catch (e) {
        // The core may be on its way back: nothing that was typed is lost.
        v.app.draft.set(message);
        setError(e instanceof Error ? e.message : String(e));
      }
    };
    if (broken) return <div className="comp"><p role="alert">{broken}</p></div>;
    return (
      <div className="comp">
        <All entries={above} props={{ chat }} />
        {error && <p role="alert">{error}</p>}
        <div className="comp-field">
          <textarea
            aria-label="Message"
            placeholder="Ask for anything"
            rows={2}
            value={text}
            onChange={(e) => v.app.draft.set(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              void send();
            }}
          />
          <div className="comp-actions">
            <All entries={actions} props={{ chat }} />
            <span />
            {chat && ['working', 'asks'].includes(statusOf(chat)) && (
              <Button size="icon" variant="secondary" aria-label="Stop" onClick={() => void v.base.call('chats.stop', { chat: chat.id })}>
                <Square size={13} />
              </Button>
            )}
            <Button size="icon" variant="primary" aria-label="Send" disabled={!text.trim()} onClick={() => void send()}>
              <ArrowUp size={15} />
            </Button>
          </div>
        </div>
      </div>
    );
  }
  v.add(Composer, View);
});
