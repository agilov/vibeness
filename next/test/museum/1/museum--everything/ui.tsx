import { Alert, Badge, Button, Checkbox, cn, Input, Progress, RadioGroup, Select, Separator, Slider, Switch, Textarea } from '@vibeness/ui';
import { Markdown } from '@vibeness/markdown';
import { Landmark } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AboveComposer, AgentMark, All, Banner, Card, cell, ChatAction, ChatMark, CHIP, Command, ComposerAction, ComposerCommand, ComposerFooter, ComposerMenu, derived, feature, IconButton, isShortcut, log, Menu, MessageFooter, One,
  Page, Panel, point, Shell, shortcut, ToolLook, TopAction, useDerived, useLive, wordsOf,
  type AgentInfo, type Chat, type ChatSummary, type Draft, type Entry, type Icon, type MenuItem, type Message, type NewChip, type ToolCall, type WindowApi,
} from '@vibeness/sdk/window';
import type { ComponentType } from 'react';
import { PAGE, type Visit } from './words.ts';
import './look.css';

const Corner = point.list<ComponentType<{ text: string }>>('museum--everything.corner');
const Middle = point.one<ComponentType<{ text: string }>>('museum--everything.middle');
const Sign: Icon = ({ size = 12 }) => <svg width={size} height={size} viewBox="0 0 16 16"><path d="M2 14H14" stroke="currentColor" /></svg>;

export default feature((v: WindowApi) => {
  const visits = v.live<{ visits: Visit[] }>('visits');
  const notes = v.live<string[]>('notes');
  const count = derived(() => visits.get()?.visits.length ?? 0);
  const pressed = cell(0);
  const width = v.kept('width', 10);
  const own = v.kept('own', 'x', { own: true });

  function Exhibits() {
    const agents: AgentInfo[] = useLive(v.agents);
    const settings = useLive(v.settings);
    const profiles = useLive(v.profiles);
    const [counted, setCounted] = useState(0);
    const [value, setValue] = useState('a');
    const [on, setOn] = useState(false);
    useEffect(() => v.follow<number>('count', () => ({ to: 3 }), setCounted), []);
    const corners = useLive(v.read(Corner));
    const middle: Entry<ComponentType<{ text: string }>> | null = useLive(v.read(Middle));
    const twice = useDerived(() => pressed.get() * 2, []);
    return (
      <section className={cn('museum-room', on && 'is-on')} aria-label="Museum">
        <p>Visits {useLive(count)}, notes {(useLive(notes) ?? []).length}, counted {counted}, twice {twice}, word {String(settings.word)}, width {useLive(width)}, {useLive(own)}</p>
        <p>{useLive(v.client).kind} {useLive(v.connected) ? 'connected' : 'away'} {profiles.length} {shortcut('k')}</p>
        {agents.slice(0, 1).map((a) => <AgentMark key={a.id} agent={a} size={16} />)}
        <All entries={corners} props={{ text: 'corner' }} />
        <One entry={middle} props={{ text: 'middle' }} />
        <Button size="sm" variant="primary" onClick={() => void v.call<string>('visit', { by: 'me' }).then((said) => log(v, 'visited', { said }))}>Visit</Button>
        <Button size="sm" variant="outline" onClick={() => { pressed.set(pressed.get() + 1); width.set(width.get() + 1); }}>Press</Button>
        <Input aria-label="Exhibit" value={value} onChange={(e) => setValue(e.target.value)} />
        <Textarea aria-label="Text" defaultValue="text" />
        <Select value={value} onValueChange={setValue} options={[{ value: 'a', label: 'A' }]} />
        <RadioGroup value={value} onValueChange={setValue} options={[{ value: 'a', label: 'A' }]} />
        <Switch aria-label="On" checked={on} onCheckedChange={setOn} />
        <Checkbox checked={on} onCheckedChange={setOn} label="Also" />
        <Slider aria-label="Size" value={3} min={0} max={9} step={1} onValueChange={() => {}} />
        <Progress value={30} label="Progress" />
        <Separator />
        <Badge variant="accent">Old</Badge>
        <Alert variant="warning" title="Do not touch">Please</Alert>
        <Markdown text="**bold** exhibit" />
        <Menu label="Museum menu" about="More" items={[{ title: 'Chosen', icon: Sign, hint: 'now', checked: true, run: () => pressed.set(10) }, { title: 'Closed', disabled: true, run: () => {} }] satisfies MenuItem[]}>Museum</Menu>
        {createPortal(<i hidden data-museum="portal" />, document.body)}
      </section>
    );
  }

  v.add(Corner, ({ text }) => <b>{text} one</b>, { order: 1 });
  v.add(Middle, ({ text }) => <b>{text} one</b>);
  v.add(Page, { title: 'Museum', icon: Landmark, render: Exhibits }, { name: 'page', order: 90 });
  v.add(Panel, { title: 'Museum', icon: Sign, keys: 'M', count: () => count.get(), fills: false, render: Exhibits }, { name: 'panel' });
  v.add(Card, { title: 'Museum', about: 'Old things', icon: Sign, render: Exhibits, place: 'chip', short: 'Mus', warns: false }, { name: 'card' });
  v.add(Banner, ({ chat }) => (useLive(pressed) > 0 ? <p role="note" aria-label="Museum banner">Pressed {useLive(pressed)} in {chat.title}</p> : null));
  v.add(TopAction, { title: 'Open the museum', icon: Landmark, keys: 'O', run: () => v.app.page.set(PAGE) }, { name: 'open' });
  v.add(Command, { title: 'Visit the museum', keys: 'V', run: () => v.app.page.set(PAGE) }, { name: 'visit' });
  v.add(ChatAction, { title: 'Exhibit it', about: 'Puts it on show', icon: Sign, isFor: (chat: ChatSummary) => chat.status !== 'broken', run: (chat) => void v.chats.rename(chat, 'On show') }, { name: 'exhibit' });
  v.add(ChatMark, ({ chat }) => <span data-museum="mark">{chat.title.length > 0 ? '·' : ''}</span>);
  v.add(AboveComposer, ({ chat }: { chat: Chat | null }) => (chat ? <p data-museum="above">{chat.status} {chat.messages.map((m) => wordsOf(m)).join('|').length}</p> : null));
  v.add(ComposerAction, () => <IconButton label="Add an exhibit" about="From the museum" icon={Sign} isOn={false} onClick={() => {
    const chips: NewChip[] = [{ kind: 'note', name: 'exhibit', text: 'An old thing' }];
    const draft: Draft = v.app.draft.get();
    v.app.draft.set({ text: `${draft.text}look ${CHIP}`, chips: [...draft.chips, ...chips] });
  }} />);
  v.add(ComposerFooter, () => <span data-museum="footer">open</span>);
  v.add(ComposerCommand, { about: 'About the museum', hint: 'room' }, { name: 'museum' });
  v.add(ComposerCommand, {
    about: 'Goes to a room',
    run: async (rest, chat) => {
      if (rest === '') throw new Error('Say which room');
      document.body.dataset.went = `${rest} ${chat !== null}`;
    },
  }, { name: 'go' });
  v.add(ComposerMenu, { title: 'From the museum', icon: Sign, key: 'u', run: () => pressed.set(5) }, { name: 'menu' });
  v.add(MessageFooter, ({ chat, message }: { chat: Chat; message: Message }) => <small data-museum="message">{chat.id !== '' && message.role}</small>);
  v.add(ToolLook, { match: (call: ToolCall) => call.title.includes('museum'), label: (call) => `Museum: ${call.status}`, Body: ({ call }) => <pre>{call.id}</pre> });

  const onKey = (e: KeyboardEvent) => void (isShortcut(e, 'y') && pressed.set(7));
  window.addEventListener('keydown', onKey);
  v.onStop(() => window.removeEventListener('keydown', onKey));

  /** For the test: what else the window half can do. */
  v.add(Command, {
    title: 'Everything in the museum',
    run: () => {
      void (async () => {
        const id = await v.chats.create({ folder: v.app.folder.get(), title: 'Made by the museum' });
        await v.chats.send(id, `say ${CHIP}`, [{ kind: 'note', name: 'thing', text: 'It is old' }]);
        // Whoever follows something that is worked out from it follows the chat.
        const chat = derived(() => v.chats.live(id).get());
        const stop = chat.subscribe(() => {});
        while (chat.get()?.status !== 'idle') await new Promise((r) => setTimeout(r, 20));
        stop();
        await v.chats.stop(id);
        v.app.chat.set(id);
        v.app.page.set(null);
        v.app.panel.set('museum--everything.panel');
        const listed = v.chats.list.get().some((c) => c.id === id);
        await v.read(Shell).get()?.value.run('true');
        document.body.dataset.museum = `${listed} ${v.id} ${v.app.profile.get()} ${v.read(Shell).get() !== null}`;
      })();
    },
  }, { name: 'everything' });
});
