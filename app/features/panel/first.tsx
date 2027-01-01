import { Button } from '@vibeness/ui';
import { ArrowLeft, ArrowRight, Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AgentMark, useLive, type AgentInfo, type WindowApi } from '@vibeness/sdk/window/internal';

/** Something to type in a terminal. A page may not do that. */
export function TypeThis({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_600);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <span className="pan-type">
      <code>{text}</code>
      <button type="button" className="pan-icon" aria-label={`Copy ${text}`} onClick={() => void navigator.clipboard?.writeText(text).then(() => setCopied(true), () => {})}>{copied ? <Check size={12} /> : <Copy size={12} />}</button>
    </span>
  );
}

const LINK = /https?:\/\/\S+/;

/**
 * Before the first chat: who answers. A page is not told who is signed in, so it says how to, and lets the user go on. One that is trusted
 * hears it, and then there is nothing to set up.
 */
export function First({ v, agents, onChoose }: { v: WindowApi; agents: AgentInfo[]; onChoose(id: string): void }) {
  const [id, setId] = useState<string | null>(null);
  const agent = agents.find((a) => a.id === id);
  const missing = agent?.missing;
  const client = useLive(v.client);
  const isTrusted = client.kind === 'project' && client.answers === true;
  /** Of those that have said so. */
  const [signedIn, setSignedIn] = useState<Record<string, boolean>>({});
  const there = agents.filter((a) => !a.missing).map((a) => a.id).join();
  useEffect(() => {
    if (!isTrusted) return;
    let late = false;
    for (const one of there.split(',').filter(Boolean))
      void v.base.call<{ signedIn: boolean } | null>('agents.account', { agent: one }).then((account) => late || !account || setSignedIn((now) => ({ ...now, [one]: account.signedIn })), () => {});
    return () => void (late = true);
  }, [v, isTrusted, there]);
  // Whoever installs it in a terminal comes back, or has both beside each other.
  useEffect(() => {
    if (!missing) return;
    const look = () => void v.base.call('base.look').catch(() => {});
    const timer = setInterval(look, 2_000);
    return () => clearInterval(timer);
  }, [v, missing]);

  if (agent) {
    const link = missing && LINK.exec(missing)?.[0];
    return (
      <section className="pan-first" aria-label={`Set up ${agent.title}`}>
        <h1>Set up {agent.title}</h1>
        <ol>
          <li data-done={!missing}>
            <b>Install it</b>
            {missing ? <p>{missing.replace(LINK, '').replace(/[:\s]+$/, '')}.{agent.install && ' Type this in a terminal:'}{link && !agent.install && <> <a href={link} target="_blank" rel="noreferrer">How to install it</a></>}</p> : <p>It is on this computer.</p>}
            {missing && agent.install && <TypeThis text={agent.install} />}
            {missing && agent.install && link && <p><a href={link} target="_blank" rel="noreferrer">Other ways to install it</a></p>}
          </li>
          <li>
            <b>{signedIn[agent.id] === false ? 'Sign in' : 'Sign in, if you have not yet'}</b>
            {agent.signIn ? <><p>{signedIn[agent.id] === false ? 'With your own account. Type this in a terminal, and start then:' : 'If you use it in a terminal already, just start. Otherwise type this there:'}</p><TypeThis text={agent.signIn} /></> : <p>It says so itself, if that is needed.</p>}
          </li>
        </ol>
        {missing && <p role="status" className="pan-wait"><i /> Waiting until it is installed…</p>}
        <footer>
          <Button variant="ghost" onClick={() => setId(null)}><ArrowLeft size={13} /> Another agent</Button>
          <Button variant="primary" disabled={Boolean(missing)} onClick={() => onChoose(agent.id)}>Start</Button>
        </footer>
      </section>
    );
  }
  return (
    <section className="pan-first" aria-label="Choose an agent">
      <h1>Who should answer?</h1>
      <p>Agents that live on this computer, with your own login. You can change it for every chat.</p>
      <div className="pan-agents">
        {agents.map((a) => (
          <button key={a.id} type="button" onClick={() => (!a.missing && signedIn[a.id] ? onChoose(a.id) : setId(a.id))}>
            <AgentMark agent={a} size={18} /><b>{a.title}</b><small data-there={!a.missing}>{a.missing ? 'Not installed' : signedIn[a.id] ? 'Signed in' : signedIn[a.id] === false ? 'Not signed in' : 'Installed'}</small><ArrowRight size={13} />
          </button>
        ))}
      </div>
    </section>
  );
}
