import { AssistantRuntimeProvider, type ThreadMessageLike, ThreadPrimitive, useExternalStoreRuntime } from '@assistant-ui/react';
import { ArrowLeft } from 'lucide-react';
import { type ComponentType, type ReactNode, useEffect, useMemo, useState } from 'react';
import type { Subagent, SubagentMessage } from '@vibeness/agent-core';
import type { ChatMessage } from '../../server/types';
import { hostApiFetch } from '../api';

interface SubagentViewProps {
  hostId: string;
  threadId: string;
  /** What the list of chats knows of it. */
  agent: Subagent;
  chatTitle: string;
  components: { UserMessage: ComponentType; AssistantMessage: ComponentType };
  convertMessage: (message: ChatMessage) => ThreadMessageLike;
  /** Requests of this subagent, to be answered here, too. */
  permissions: ReactNode;
  onBack: () => void;
  /** Goes to the main agent, with the beginning of a message about this one. */
  onStepIn: () => void;
}

const POLL_MS = 700;
const ENDS: Record<Subagent['state'], string | null> = {
  running: null,
  waiting: null,
  done: 'Finished.',
  failed: 'Failed.',
  stopped: 'Stopped.',
};

/** What a subagent does. It can only be read: whoever wants something from it tells the main agent. */
export function SubagentView({ hostId, threadId, agent, chatTitle, components, convertMessage, permissions, onBack, onStepIn }: SubagentViewProps) {
  const [messages, setMessages] = useState<SubagentMessage[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const active = agent.state === 'running' || agent.state === 'waiting';

  useEffect(() => {
    let revision = '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stale = false;
    const load = async () => {
      try {
        const query = new URLSearchParams({ threadId, id: agent.id, revision });
        const res = await hostApiFetch(hostId, `/subagent?${query}`);
        const data = (await res.json()) as { revision?: number; messages?: SubagentMessage[]; error?: string };
        if (stale) return;
        if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
        revision = String(data.revision);
        if (data.messages) setMessages(data.messages);
        setError(null);
      } catch (err) {
        if (!stale) setError(err instanceof Error ? err.message : String(err));
      }
      if (!stale && active) timer = setTimeout(load, POLL_MS);
    };
    void load();
    return () => {
      stale = true;
      clearTimeout(timer);
    };
    // Its end brings the last words: hence once more after `active`.
  }, [hostId, threadId, agent.id, active]);

  const shown = useMemo(() => (messages ?? []) as ChatMessage[], [messages]);
  const runtime = useExternalStoreRuntime({
    isRunning: active,
    messages: shown,
    convertMessage,
    onNew: async () => {},
  });

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ThreadPrimitive.Root className="dt-thread vn-subagent-view" aria-label={`Subagent ${agent.number}`}>
        <div className="vn-subagent-head">
          <button type="button" onClick={onBack} title={`Back to “${chatTitle}” (Esc)`}>
            <ArrowLeft size={13} />
            <span>{chatTitle}</span>
          </button>
          <strong>
            Subagent {agent.number}: {agent.title}
          </strong>
        </div>
        <ThreadPrimitive.Viewport className="dt-viewport">
          <ThreadPrimitive.Messages components={components} />
          {messages?.length === 0 && <p className="vn-subagent-note">It has not said anything yet.</p>}
          {ENDS[agent.state] && (
            <p className="vn-subagent-note" data-state={agent.state}>
              {ENDS[agent.state]} {agent.error}
            </p>
          )}
        </ThreadPrimitive.Viewport>
        <div className="dt-composer-wrap">
          {error && <p className="vn-subagent-note" data-state="failed">{error}</p>}
          {permissions}
          <button type="button" className="vn-subagent-step-in" onClick={onStepIn}>
            To step in, write to the main agent
          </button>
        </div>
      </ThreadPrimitive.Root>
    </AssistantRuntimeProvider>
  );
}
