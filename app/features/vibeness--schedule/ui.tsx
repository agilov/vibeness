import { Button, Input, Select, Switch, Textarea } from '@vibeness/ui';
import { CalendarClock, Pencil, Play, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { cell, ChatAction, ComposerCommand, feature, FolderField, hostOf, IconButton, Page, useLive } from '@vibeness/sdk/window/internal';
import { inWords, type Plan, type When } from './times.ts';
import './schedule.css';

const PAGE = 'vibeness--schedule.page';
/** The week begins on Monday here. */
const DAYS: Array<[number, string]> = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
type Draft = Pick<Plan, 'text' | 'folder' | 'agent' | 'chat' | 'when'> & { id?: string };

const pad = (n: number) => String(n).padStart(2, '0');
/** As the field for a date and a time wants it, which knows no time zone. */
const localOf = (at: number) => {
  const d = new Date(at);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const inAnHour = () => Math.ceil((Date.now() + 3_600_000) / 900_000) * 900_000;
const dayOf = (at: number) => new Date(at).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default feature((v) => {
  const plans = v.live<Plan[]>('all');
  /** Null: the list only. */
  const draft = cell<Draft | null>(null);
  const begin = (text = '', chat: string | null = null) => {
    draft.set({ text, chat, folder: v.app.folder.get(), agent: v.app.start.get().agent ?? null, when: { kind: 'days', time: '09:00', days: [1, 2, 3, 4, 5] } });
    v.app.page.set(PAGE);
  };

  function Times({ when, onChange }: { when: When; onChange(when: When): void }) {
    const kinds = [{ value: 'once', label: 'Once' }, { value: 'days', label: 'On days of the week' }, { value: 'every', label: 'Again and again' }];
    const pick = (kind: string) => onChange(kind === 'once' ? { kind: 'once', at: inAnHour() } : kind === 'every' ? { kind: 'every', minutes: 60 } : { kind: 'days', time: '09:00', days: [1, 2, 3, 4, 5] });
    return (
      <div className="plan-when">
        <div role="group" aria-label="How often"><Select value={when.kind} options={kinds} onValueChange={pick} /></div>
        {when.kind === 'once' && <Input type="datetime-local" aria-label="When" value={localOf(when.at)} min={localOf(Date.now())} onChange={(e) => e.target.value && onChange({ kind: 'once', at: new Date(e.target.value).getTime() })} />}
        {when.kind === 'every' && <label>every <Input type="number" aria-label="Minutes" min={5} max={10_080} value={when.minutes || ''} onChange={(e) => onChange({ kind: 'every', minutes: Number(e.target.value) })} /> minutes</label>}
        {when.kind === 'days' && <Input type="time" aria-label="Time" value={when.time} onChange={(e) => onChange({ ...when, time: e.target.value })} />}
        {when.kind === 'days' && (
          <div className="plan-days" role="group" aria-label="Days">
            {DAYS.map(([day, name]) => <button key={day} type="button" aria-pressed={when.days.includes(day)} onClick={() => onChange({ ...when, days: when.days.includes(day) ? when.days.filter((d) => d !== day) : [...when.days, day] })}>{name}</button>)}
          </div>
        )}
      </div>
    );
  }

  function Form({ of }: { of: Draft }) {
    const [error, setError] = useState<string | null>(null);
    const chats = useLive(v.chats.list);
    const here = useLive(v.app.here);
    const agents = useLive(v.base.agentsAt(here)).filter((a) => a.missing === null);
    const patch = (some: Partial<Draft>) => {
      setError(null);
      draft.set({ ...of, ...some });
    };
    const chat = of.chat && chats.find((c) => c.id === of.chat || (hostOf(c.id) === here && c.id.endsWith(of.chat!)));
    const save = () => void v.call('save', { ...of, agent: of.agent ?? agents[0]?.id ?? null }).then(() => draft.set(null), (e: Error) => setError(e.message));
    return (
      <form aria-label={of.id ? 'Change it' : 'New'} onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Textarea autoFocus aria-label="What is to be done" placeholder="Look through the new issues and sum them up" rows={4} value={of.text} onChange={(e) => patch({ text: e.target.value })} />
        <Times when={of.when} onChange={(when) => patch({ when })} />
        {of.chat !== null ? (
          <p>It goes on in the chat “{chat ? chat.title : 'that is gone'}”. <button type="button" className="plan-link" onClick={() => patch({ chat: null })}>In a new chat each time</button></p>
        ) : (
          <>
            {here === null ? <FolderField label="Folder" value={of.folder} call={v.base.call} onChange={(folder) => patch({ folder })} /> : <Input aria-label="Folder" value={of.folder} onChange={(e) => patch({ folder: e.target.value })} />}
            {agents.length > 1 && <div role="group" aria-label="Agent"><Select value={of.agent ?? agents[0]!.id} options={agents.map((a) => ({ value: a.id, label: a.title }))} onValueChange={(agent) => patch({ agent })} /></div>}
          </>
        )}
        <small>It may do what an agent may in a new chat. Where it has to ask, it waits for you.</small>
        {error && <p role="alert">{error}</p>}
        <footer>
          <Button type="button" variant="ghost" onClick={() => draft.set(null)}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={!of.text.trim()}>{of.id ? 'Save' : 'Schedule'}</Button>
        </footer>
      </form>
    );
  }

  function One({ plan }: { plan: Plan }) {
    const [error, setError] = useState<string | null>(null);
    const chats = useLive(v.chats.list);
    const here = useLive(v.app.here);
    const failed = (e: Error) => setError(e.message);
    const did = plan.last?.chat ? chats.find((c) => hostOf(c.id) === here && c.id.endsWith(plan.last!.chat!)) : undefined;
    const open = () => {
      v.app.page.set(null);
      v.app.chat.set(did!.id);
    };
    return (
      <li aria-label={plan.title}>
        <Switch aria-label={`${plan.title}: on`} checked={plan.on} onCheckedChange={(on) => void v.call('set', { id: plan.id, on }).then(() => setError(null), failed)} />
        <div>
          <b title={plan.text}>{plan.title}</b>
          <span>{inWords(plan.when)}{plan.on && plan.next !== null && plan.when.kind !== 'once' && `, next ${dayOf(plan.next)}`}</span>
          {plan.last && <span data-failed={plan.last.error !== undefined}>Last {dayOf(plan.last.at)}: {plan.last.error ?? (did ? <button type="button" className="plan-link" onClick={open}>open the chat</button> : 'its chat is gone')}</span>}
          {error && <p role="alert">{error}</p>}
        </div>
        <IconButton icon={Play} label={`Do it now: ${plan.title}`} onClick={() => void v.call('now', { id: plan.id }).then(() => setError(null), failed)} />
        <IconButton icon={Pencil} label={`Change ${plan.title}`} onClick={() => draft.set({ id: plan.id, text: plan.text, folder: plan.folder, agent: plan.agent, chat: plan.chat, when: plan.when })} />
        <IconButton icon={Trash2} label={`Remove ${plan.title}`} onClick={() => void v.call('remove', { id: plan.id }).catch(failed)} />
      </li>
    );
  }

  function View() {
    const all = useLive(plans) ?? [];
    const now = useLive(draft);
    const here = useLive(v.app.here);
    const host = useLive(v.base.hosts).find((h) => h.id === here);
    return (
      <div className="plan">
        <h1>Schedule</h1>
        <p>An agent begins by itself at the time you set, {here === null ? 'as long as Vibeness is open and this computer is awake. What was missed by a few hours is done when it is back' : `on ${host?.name ?? 'the host of this chat'}, also while this computer is off`}.</p>
        {all.length > 0 && <ul>{[...all].sort((a, b) => Number(b.on) - Number(a.on) || (a.next ?? 0) - (b.next ?? 0)).map((plan) => <One key={plan.id} plan={plan} />)}</ul>}
        {now ? <Form key={now.id ?? 'new'} of={now} /> : <Button variant="outline" onClick={() => begin()}><Plus size={13} /> New</Button>}
      </div>
    );
  }

  v.add(Page, { title: 'Schedule', icon: CalendarClock, render: View }, { name: 'page', order: 3 });
  v.add(ComposerCommand, { about: 'Has an agent do something at a set time, once or again and again', hint: 'what is to be done', run: (rest) => begin(rest) }, { name: 'schedule' });
  v.add(ChatAction, { title: 'Go on at a set time…', icon: CalendarClock, isFor: (c) => c.status !== 'broken' && !c.from, run: (chat) => begin('', chat) }, { name: 'later' });
});
