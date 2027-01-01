import { Button } from '@vibeness/ui';
import { ArrowLeft, ArrowRight, Check } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AgentMark, derived, feature, FolderField, Shell, useLive, type Account, type AgentInfo } from '@vibeness/sdk/window/internal';
import { First } from '@vibeness/sdk/window/preview';
import './first.css';

const STEPS = ['Agent', 'Set up', 'Folder'];

export default feature((v) => {
  const done = v.live<boolean>('done');
  // An agent without any login, such as one of the user, is ready as it is.
  const isNeeded = derived(() => {
    const agents = v.agents.get();
    return done.get() === false && v.chats.list.get().length === 0 && agents.length > 0 && !agents.some((a) => !a.missing && !a.signIn);
  });

  const skip = () => void v.call('finish');

  /** Undefined while it is being asked. */
  function useAccounts(agents: AgentInfo[], again: number): Record<string, Account | null | undefined> {
    const [all, setAll] = useState<Record<string, Account | null>>({});
    const ids = agents.filter((a) => !a.missing).map((a) => a.id).join();
    useEffect(() => {
      let late = false;
      for (const agent of ids.split(',').filter(Boolean))
        void v.base.call<Account | null>('agents.account', { agent }).catch(() => null).then((account) => late || setAll((now) => ({ ...now, [agent]: account })));
      return () => void (late = true);
    }, [ids, again]);
    return all;
  }

  function View() {
    const agents = useLive(v.agents);
    const features = useLive(v.base.features);
    const shell = useLive(v.read(Shell));
    const [again, setAgain] = useState(0);
    const accounts = useAccounts(agents, again);
    const [step, setStep] = useState(0);
    const [id, setId] = useState<string | null>(null);
    const [folder, setFolder] = useState('~/Vibeness');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const agent = agents.find((a) => a.id === id);
    const account = agent && accounts[agent.id];
    const isReady = (a: AgentInfo) => !a.missing && accounts[a.id]?.signedIn === true;
    const says = (a: AgentInfo) => (a.missing ? 'Not installed' : accounts[a.id] === undefined ? 'Looking…' : isReady(a) ? 'Ready' : 'Not signed in');
    const go = (to: number) => {
      setError(null);
      setStep(to);
      // The terminal was for signing in.
      if (to === 2) v.app.panel.set(null);
    };
    // Whoever installs or signs in elsewhere comes back to this window.
    useEffect(() => {
      const look = () => setAgain((n) => n + 1);
      window.addEventListener('focus', look);
      return () => window.removeEventListener('focus', look);
    }, []);
    const finish = async () => {
      setBusy(true);
      setError(null);
      try {
        const at = await v.call<string>('folder', { folder });
        await v.base.call('profiles.change', { id: v.app.profile.get(), folder: at, agent: agent!.id });
        await v.call('finish');
      } catch (e) {
        setError((e as Error).message);
        setBusy(false);
      }
    };
    return (
      <div className="first">
        <ol className="first-steps">
          {STEPS.map((name, i) => <li key={name} data-state={i < step ? 'done' : i === step ? 'current' : undefined} aria-current={i === step ? 'step' : undefined}><i>{i < step ? <Check size={10} /> : i + 1}</i> {name}</li>)}
        </ol>
        {step === 0 && (
          <section>
            <h1>Pick an agent to work with</h1>
            <p>Vibeness works with agents that live on your computer, with your own login. You can use the others later.</p>
            <div className="first-agents">
              {agents.map((a) => (
                <button key={a.id} type="button" onClick={() => { setId(a.id); go(isReady(a) ? 2 : 1); }}>
                  <span className="first-mark"><AgentMark agent={a} size={20} /></span>
                  <b>{a.title}</b>
                  <span>{features.find((f) => f.id === a.id.split('.')[0])?.description}</span>
                  <em data-ready={isReady(a)}>{says(a)} <ArrowRight size={13} /></em>
                </button>
              ))}
            </div>
          </section>
        )}
        {step === 1 && agent && (
          <section>
            <h1>Set up {agent.title}</h1>
            {agent.missing ? (
              <>
                <p>{agent.missing}</p>
                {agent.install && (shell
                  ? <Button variant="outline" title={agent.install} onClick={() => void shell.value.run(agent.install!).then(() => v.base.call('base.look')).then(() => setAgain((n) => n + 1), (e: Error) => setError(e.message))}>Install</Button>
                  : <code>{agent.install}</code>)}
              </>
            ) : account?.signedIn ? <p role="status">Signed in{account.name && ` as ${account.name}`}.</p> : (
              <>
                <p>{account === null ? 'It cannot be found out whether you are signed in. If you are, go on.' : `Sign in with your own account. ${shell ? 'A terminal opens beside this and says what to do.' : 'Type this in a terminal:'}`}</p>
                {agent.signIn && (shell
                  ? <Button variant="outline" onClick={() => void shell.value.run(agent.signIn!).then(() => setAgain((n) => n + 1), (e: Error) => setError(e.message))}>Sign in</Button>
                  : <code>{agent.signIn}</code>)}
              </>
            )}
            {error && <p role="alert">{error}</p>}
            <footer>
              <Button variant="ghost" onClick={() => go(0)}><ArrowLeft size={13} /> Another agent</Button>
              <Button variant="primary" disabled={agent.missing !== null} onClick={() => go(2)}>Go on</Button>
            </footer>
          </section>
        )}
        {step === 2 && (
          <section>
            <h1>Where do you work?</h1>
            <p>New chats start in this folder: a project, or a place for all of them. Each chat can have another one.</p>
            <form onSubmit={(e) => { e.preventDefault(); void finish(); }}>
              <FolderField label="Folder" value={folder} call={v.base.call} onChange={(chosen) => { setFolder(chosen); setError(null); }} />
              {error && <p role="alert">{error}</p>}
              <footer>
                <Button type="button" variant="ghost" onClick={() => go(0)}><ArrowLeft size={13} /> Back</Button>
                <Button type="submit" variant="primary" loading={busy} disabled={!folder.trim() || busy}>Start</Button>
              </footer>
            </form>
          </section>
        )}
        <button type="button" className="first-skip" onClick={skip}>Skip</button>
      </div>
    );
  }
  v.add(First, { isNeeded, render: View, skip });
});
