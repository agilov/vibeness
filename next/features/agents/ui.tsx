import { Button, Input } from '@vibeness/ui';
import { Bot, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AgentMark, feature, useLive } from '@vibeness/sdk/window';
import { Page } from '@features/desktop';
import { Shell } from '@features/terminal';
import { KNOWN, type Own } from './types.ts';
import './agents.css';

export default feature((v) => {
  const added = v.live<Array<string | Own>>('added');

  function View() {
    const all = useLive(added) ?? [];
    const agents = useLive(v.base.agents);
    const shell = useLive(v.read(Shell));
    const [error, setError] = useState<string | null>(null);
    const [draft, setDraft] = useState<{ name: string; line: string } | null>(null);
    const attempt = (work: Promise<unknown>) => work.then(() => (setError(null), true), (e: Error) => (setError(e.message), false));
    const look = () => void v.call('look').catch(() => {});
    // Whoever has installed one elsewhere comes back to this window.
    useEffect(() => {
      window.addEventListener('focus', look);
      return () => window.removeEventListener('focus', look);
    }, []);
    const run = (command: string) => void attempt(shell!.value.run(command).then(look));
    const line = (one: Own, known: (typeof KNOWN)[number] | undefined, isAdded: boolean) => {
      const agent = agents.find((a) => a.id === `agents.${one.id}`);
      return (
        <li key={one.id} aria-label={one.name}>
          <AgentMark agent={{ mark: agent?.mark ?? null }} />
          <span>
            <b>{one.name}</b>
            <small>{known ? known.about : [one.command, ...one.args].join(' ')}</small>
            {agent?.missing && <small className="agents-missing">{agent.missing}</small>}
          </span>
          {isAdded && known && agent?.missing && shell && <Button size="sm" variant="outline" onClick={() => run(known.install)}>Install</Button>}
          {isAdded && known && agent && !agent.missing && shell && <Button size="sm" variant="ghost" onClick={() => run(known.signIn)}>Sign in</Button>}
          {isAdded ? <Button size="sm" variant="ghost" onClick={() => void attempt(v.call('remove', { id: one.id }))}>Remove</Button> : <Button size="sm" variant="outline" onClick={() => void attempt(v.call('add', { id: one.id }))}>Add</Button>}
        </li>
      );
    };
    const own = all.filter((a) => typeof a !== 'string');
    return (
      <div className="agents">
        <header>
          <div>
            <h1>More agents</h1>
            <p>Any agent that speaks the Agent Client Protocol. All profiles share its login, and pages and websites cannot use it.</p>
          </div>
          {!draft && <Button size="sm" variant="outline" onClick={() => setDraft({ name: '', line: '' })}><Plus size={14} /> Add your own</Button>}
        </header>
        {draft && (
          <form aria-label="Add your own" onSubmit={(e) => { e.preventDefault(); void attempt(v.call('write', draft)).then((done) => done && setDraft(null)); }}>
            <label>Name<Input autoFocus value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></label>
            <label>Command<Input spellCheck={false} placeholder="my-agent --acp" value={draft.line} onChange={(e) => setDraft({ ...draft, line: e.target.value })} /></label>
            <Button type="submit" size="sm" variant="primary" disabled={!draft.name.trim() || !draft.line.trim()}>Add</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
          </form>
        )}
        {error && <p role="alert">{error}</p>}
        <ul>
          {own.map((one) => line(one, undefined, true))}
          {KNOWN.map((one) => line(one, one, all.includes(one.id)))}
        </ul>
      </div>
    );
  }
  v.add(Page, { title: 'More agents', icon: Bot, render: View }, { name: 'page', order: 1 });
});
