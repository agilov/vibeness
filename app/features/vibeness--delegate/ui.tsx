import { Button } from '@vibeness/ui';
import { Markdown } from '@vibeness/markdown';
import { MessageSquarePlus, Square, UsersRound } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { AboveComposer, AgentMark, All, cell, feature, Feed, hostOf, One, Panel, ToolLook, useLive, type Chat, type ChatSummary, type ToolPart } from '@vibeness/sdk/window/internal';
import './delegate.css';

const TOOL = /vibeness--delegate_(start|wait|stop|agents)$/;
const isAtWork = ({ status }: ChatSummary) => status === 'working' || status === 'asks';

export default feature((v) => {
  const PANEL = `${v.id}.panel`;
  /** The one that is shown, by the chat it belongs to. */
  const shown = cell<Record<string, string>>({});
  const trouble = cell<string | null>(null);
  const guestsOf = (chat: string | null, all: ChatSummary[]) => all.filter((c) => c.isGuest && c.aside === chat).sort((a, b) => b.at - a.at);
  const show = ({ id, aside }: ChatSummary) => {
    shown.set({ ...shown.get(), [aside!]: id });
    v.app.panel.set(PANEL);
  };
  const attempt = (work: Promise<unknown>) => void work.then(() => trouble.set(null), (e: Error) => trouble.set(e.message));

  function useAgent(chat: ChatSummary) {
    const agents = useLive(useMemo(() => v.base.agentsAt(hostOf(chat.id)), [chat.id]));
    return agents.find((a) => a.id === chat.agent);
  }
  const Name = ({ chat }: { chat: ChatSummary }) => {
    const agent = useAgent(chat);
    const host = useLive(v.base.allHosts).find((h) => h.id === hostOf(chat.id));
    // Where the chat itself is needs no words.
    const elsewhere = host && hostOf(chat.id) !== hostOf(chat.aside) ? ` on ${host.name}` : '';
    return <>{agent && <AgentMark agent={agent} size={13} />}<span>{agent?.title ?? 'Another agent'}{elsewhere}</span></>;
  };

  /** What it wants to do is asked in the way of the chat. */
  function Asks({ id }: { id: string }) {
    const live = useLive(useMemo(() => v.chats.live(id), [id]));
    const feed = useLive(v.read(Feed));
    const above = useLive(v.read(AboveComposer)).filter((e) => e.feature === feed?.feature);
    return live.id ? <All entries={above} props={{ chat: live }} /> : null;
  }

  /** Those that are at work for this chat, where the user looks. */
  function Working({ chat }: { chat: Chat | null }) {
    const guests = guestsOf(chat?.id ?? null, useLive(v.base.asides)).filter(isAtWork);
    const isOpen = useLive(v.app.panel) === PANEL;
    if (!chat || chat.aside || guests.length === 0) return null;
    return (
      <div className="guests-now">
        {guests.map((guest) => (
          <div key={guest.id}>
            <button type="button" className="guests-line" title="Show what they say" onClick={() => show(guest)}><Name chat={guest} /><small>{guest.status === 'asks' ? 'needs your answer' : 'is at work'}</small><em>{guest.title}</em></button>
            {guest.status === 'asks' && !isOpen && <Asks id={guest.id} />}
          </div>
        ))}
      </div>
    );
  }

  function View() {
    const chat = useLive(v.app.chat);
    const guests = guestsOf(chat, useLive(v.base.asides));
    const chosen = useLive(shown)[chat ?? ''];
    const guest = guests.find((g) => g.id === chosen) ?? guests[0];
    if (!guest) return <p className="guests-note">Tell your agent to hand work to another one, such as “Let Codex review this” or “Build it on my Linux host”. What they say to each other is here.</p>;
    return (
      <div className="guests">
        {guests.length > 1 && (
          <div className="guests-tabs" role="tablist" aria-label="Agents with work">
            {guests.map((g) => <button key={g.id} type="button" role="tab" aria-selected={g === guest} onClick={() => show(g)}><Name chat={g} /></button>)}
          </div>
        )}
        <Talk key={guest.id} guest={guest} />
      </div>
    );
  }

  function Talk({ guest }: { guest: ChatSummary }) {
    const live = useLive(useMemo(() => v.chats.live(guest.id), [guest.id]));
    const feed = useLive(v.read(Feed));
    const error = useLive(trouble);
    const [busy, setBusy] = useState(false);
    useEffect(() => () => trouble.set(null), []);
    const keep = () => {
      setBusy(true);
      attempt(v.base.call('chats.own', { chat: guest.id }).then(() => {
        v.app.panel.set(null);
        v.app.chat.set(guest.id);
      }).finally(() => setBusy(false)));
    };
    return (
      <>
        <header className="guests-head">
          <Name chat={guest} />
          {isAtWork(guest)
            ? <Button size="sm" variant="ghost" onClick={() => attempt(v.base.call('chats.stop', { chat: guest.id }))}><Square size={11} /> Stop</Button>
            : <Button size="sm" variant="ghost" disabled={busy} title="It goes on as a chat of its own" onClick={keep}><MessageSquarePlus size={13} /> Keep as a chat</Button>}
        </header>
        {live.id && <One entry={feed} props={{ chat: live }} />}
        <div className="guests-asks"><Asks id={guest.id} /></div>
        {error && <p role="alert" className="guests-error">{error}</p>}
      </>
    );
  }

  const nameIn = ({ name, title }: Pick<ToolPart, 'name' | 'title'>) => TOOL.exec(name ?? '')?.[1] ?? TOOL.exec(title)?.[1];
  /** Agents put what a tool was told at different depths. */
  const said = (input: unknown): Record<string, unknown> => {
    const all = (input ?? {}) as Record<string, any>;
    return all.prompt !== undefined || all.agent !== undefined ? all : (all.arguments ?? all.Arguments ?? all);
  };
  function Body({ call }: { call: ToolPart }) {
    const { prompt } = said(call.input);
    return (
      <div className="guests-call">
        {typeof prompt === 'string' && <blockquote>{prompt}</blockquote>}
        {call.output && <Markdown text={call.output} />}
      </div>
    );
  }
  v.add(ToolLook, {
    match: (call) => nameIn(call) !== undefined,
    label: (call) => {
      const { agent, host } = said(call.input);
      if (nameIn(call) === 'agents') return 'Looking who could help';
      const name = `${typeof agent === 'string' ? agent : 'another agent'}${typeof host === 'string' && host ? ` on ${host}` : ''}`;
      return nameIn(call) === 'start' ? `Delegating to ${name}` : nameIn(call) === 'stop' ? `Stopping ${name}` : `Waiting for ${name}`;
    },
    Body,
  });
  v.add(AboveComposer, Working, { order: 5 });
  v.add(Panel, { title: 'Delegation', icon: UsersRound, fills: true, count: () => guestsOf(v.app.chat.get(), v.base.asides.get()).filter(isAtWork).length, render: View }, { name: 'panel', order: 4 });
});
