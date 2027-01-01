import { Check, ChevronDown, ChevronRight, ChevronUp, Loader2, RotateCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { AgentMark, ComposerFooter, FactsOfModels, feature, inWords, keepInView, modelsOf, statusOf, tierOf, useLive, usePane, usePopover, usualOf, type Account, type AgentInfo, type Chat, type Model, type ModelFacts, type Option } from '@vibeness/sdk/window/internal';
import './choices.css';

export default feature((v) => {
  /** Which agents are being asked what they offer, and what came of it. */
  const asking = new Set<string>();

  /** What there is to choose, and what is chosen, for this chat or the next one. */
  function useChoices(chat: Chat | null) {
    const agents = useLive(usePane(v).agents);
    const client = useLive(v.client);
    const start = useLive(v.app.start);
    const profile = useLive(v.app.profile);
    const kept = useLive(v.profiles).find((p) => p.id === profile)?.wants;
    const agent = agents.find((a) => a.id === (chat ? chat.agent : start.agent)) ?? (chat?.agent ? undefined : agents[0]);
    // Before the first answer, what the agent offered the last time.
    const options = chat?.options.length ? chat.options : (agent?.options ?? []);
    const wants = chat ? chat.wants : start.wants;
    const of = (kind: Option['kind']) => options.find((o) => o.kind === kind && (kind !== 'mode' || ((client.kind === 'owner' || client.answers === true) && !chat?.from)));
    /** A choice waits until the agent has taken it, or stays when there is no process to take it. */
    const valueOf = (o: Option | undefined) => (!o ? undefined : o.refused || chat?.run || !o.choices.some((c) => c.id === wants[o.id]) ? o.current : wants[o.id]);
    const choose = (picked: Record<string, string>) => {
      if (!chat) return v.app.start.set({ ...start, wants: { ...wants, ...picked } });
      for (const [option, value] of Object.entries(picked)) void v.base.call('chats.configure', { chat: chat.id, option, value });
    };
    const chooseAgent = (id: string) => v.app.start.set({ agent: id, wants: kept?.[id] ?? {} });
    return { agents, agent, model: of('model'), effort: of('effort'), mode: of('mode'), valueOf, choose, chooseAgent };
  }

  /** With several logins of an agent, one can be chosen for the next chat alone. The main one is changed in Settings. */
  function useLogins() {
    const known = useLive(v.base.logins);
    const at = useLive(v.app.profile);
    // Those of a host are not known here.
    const isHere = useLive(usePane(v).here) === null;
    return (agent: string) => {
      const uses = isHere ? known?.uses[at]?.[agent.split('.')[0]!] : undefined;
      if (!known || !uses || uses.all.length < 2) return [];
      return uses.all.flatMap((id) => known.logins.filter((l) => l.id === id)).map(({ id, name }) => ({ id, name, isMain: id === uses.main }));
    };
  }

  function LoginRow({ agent, login, isChosen, onPick }: { agent: AgentInfo; login: { id: string; name: string; isMain: boolean }; isChosen: boolean; onPick(): void }) {
    const [isOut, setOut] = useState(false);
    useEffect(() => {
      let late = false;
      void v.base.call<Account | null>('agents.account', { agent: agent.id, login: login.id }).then((a) => late || setOut(a?.signedIn === false), () => {});
      return () => void (late = true);
    }, [agent.id, login.id]);
    return (
      <button type="button" role="menuitemradio" aria-checked={isChosen} className="vn-md-row choices-login-row" data-selected={isChosen} title={login.name} onClick={onPick}>
        <span className="vn-md-row-main"><span className="vn-md-row-name">{login.name}</span></span>
        <span className="vn-md-row-right">
          {isOut ? <span className="vn-md-row-tier choices-out">Not signed in</span> : login.isMain && <span className="vn-md-row-tier">Usual</span>}
          {isChosen && <Check size={13} className="vn-hm-check" />}
        </span>
      </button>
    );
  }

  function AgentPicker({ agents, agent, onChoose }: { agents: AgentInfo[]; agent: AgentInfo; onChoose(id: string): void }) {
    const { ref, isOpen, setOpen, close } = usePopover();
    const loginsOf = useLogins();
    const wanted = useLive(v.app.login);
    const own = loginsOf(agent.id);
    const login = own.find((l) => l.id === wanted) ?? own.find((l) => l.isMain);
    const pick = (a: AgentInfo, l?: { id: string; isMain: boolean }) => {
      close();
      if (a.id !== agent.id) onChoose(a.id);
      v.app.login.set(l && !l.isMain ? l.id : null);
    };
    return (
      <div className="vn-hm-wrap" ref={ref}>
        <button type="button" className="vn-hm-trigger vn-harness-trigger" data-open={isOpen} aria-expanded={isOpen} aria-label={`Agent: ${agent.title}${login ? `, ${login.name}` : ''}`} onClick={() => setOpen(!isOpen)}>
          <AgentMark agent={agent} size={13} /><span>{agent.title}</span>{login && <span className="vn-hm-trigger-tier choices-login">{login.name}</span>}<ChevronDown size={11} className="vn-hm-trigger-caret" />
        </button>
        {isOpen && (
          <div ref={keepInView} className="vn-hm-popover vn-harness-menu" data-dir="up" role="menu" aria-label="Agent">
            <div className="vn-md-header"><span>Agent</span></div>
            <div className="vn-harness-list">
              {agents.map((a) => {
                const logins = a.missing ? [] : loginsOf(a.id);
                if (logins.length > 0) {
                  return (
                    <div key={a.id} role="group" aria-label={a.title}>
                      <div className="choices-login-of"><AgentMark agent={a} size={14} /><span className="vn-md-row-name">{a.title}</span></div>
                      {logins.map((l) => <LoginRow key={l.id} agent={a} login={l} isChosen={a.id === agent.id && l.id === login?.id} onPick={() => pick(a, l)} />)}
                    </div>
                  );
                }
                const isChosen = a.id === agent.id;
                return (
                  <button key={a.id} type="button" role="menuitemradio" aria-checked={isChosen} className="vn-md-row" data-selected={isChosen} disabled={a.missing !== null} title={a.missing ?? a.title} onClick={() => pick(a)}>
                    <span className="vn-md-row-main"><AgentMark agent={a} size={14} /><span className="vn-md-row-name">{a.title}</span>{a.missing && <span className="vn-md-row-tier">Not installed</span>}</span>
                    {isChosen && <span className="vn-md-row-right"><Check size={13} className="vn-hm-check" /></span>}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  }

  function View({ chat }: { chat: Chat | null }) {
    const { agents, agent, model, effort, mode, valueOf, choose, chooseAgent } = useChoices(chat);
    const { ref, isOpen, setOpen, close } = usePopover();
    const [, redraw] = useState(0);
    const [error, setError] = useState<string | null>(null);
    const [showOld, setShowOld] = useState(false);
    const [showModes, setShowModes] = useState(false);
    const [showOthers, setShowOthers] = useState(false);
    const others = agents.filter((a) => a.id !== agent?.id && a.missing === null);
    const [efforts, setEfforts] = useState<string | null>(null);
    const models = useMemo(() => modelsOf(model), [model]);
    const id = agent?.id;
    const factsOf = useLive(v.read(FactsOfModels))?.value;
    const [facts, setFacts] = useState<Map<string, ModelFacts>>(new Map());
    // Only for whoever looks at them.
    useEffect(() => {
      if (!isOpen || !factsOf || models.length === 0) return;
      let late = false;
      const all = models.map((m) => ({ id: usualOf(m), name: m.name, about: m.about }));
      void factsOf(all).then((found) => late || setFacts(new Map(all.flatMap((m, i) => (found[i] ? [[m.name, found[i]]] : [])))), () => {});
      return () => void (late = true);
    }, [isOpen, factsOf, models]);
    const isPanel = useLive(v.client).kind === 'project';
    const loginsOf = useLogins();
    const login = chat && loginsOf(chat.agent ?? '').find((l) => l.id === chat.loginId)?.name;
    const isAsking = id !== undefined && asking.has(`${v.app.profile.get()} ${id}`);

    const ask = (agentId: string) => {
      const key = `${v.app.profile.get()} ${agentId}`;
      if (asking.has(key)) return;
      asking.add(key);
      setError(null);
      redraw((n) => n + 1);
      void v.base.call('agents.ask', { agent: agentId }).catch((e: Error) => setError(e.message)).finally(() => {
        asking.delete(key);
        redraw((n) => n + 1);
      });
    };
    // An agent that has never been used has not said yet what there is.
    const isUnknown = agent !== undefined && agent.options.length === 0 && agent.commands.length === 0 && !agent.missing;
    useEffect(() => {
      // On a page there is no other place that would say so, and its commands are wanted with the first "/".
      if ((isOpen || isPanel) && isUnknown) ask(id!);
      if (!isOpen) {
        setShowOld(false);
        setShowModes(false);
        setShowOthers(false);
        setEfforts(null);
      }
    }, [isOpen, isPanel, isUnknown, id]);

    if (!agent) return null;
    const current = valueOf(model);
    const chosen = models.find((m) => m.variants.some((x) => x.id === current));
    const isVariant = (m: Model) => m.variants.length > 1;
    const modeNow = mode?.choices.find((c) => c.id === valueOf(mode));
    const effortNow = effort?.choices.find((c) => c.id === valueOf(effort));
    const tier = chosen && isVariant(chosen) ? chosen.variants.find((x) => x.id === current)!.tier : effortNow ? tierOf(effortNow.name) : '';
    const refused = [model, effort, mode].find((o) => o?.refused);
    const name = chosen?.name.replace(/\s*\(recommended\)\s*/i, '') ?? (isAsking ? 'Loading…' : 'Model');

    const row = (m: Model) => {
      const isChosen = m === chosen;
      const choices = isVariant(m) ? m.variants.map((x) => ({ key: x.id, label: x.tier || m.name, isNow: x.id === current, pick: { [model!.id]: x.id } })) : (effort?.choices ?? []).map((c) => ({ key: c.id, label: tierOf(c.name), isNow: isChosen && c.id === valueOf(effort), pick: { ...(!isChosen && { [model!.id]: usualOf(m) }), [effort!.id]: c.id } }));
      const isWide = efforts === m.name;
      return (
        <div key={m.name} className="vn-md-row-wrap">
          <div className="choices-row">
            <button type="button" role="menuitemradio" aria-checked={isChosen} className="vn-md-row" data-selected={isChosen} title={[m.about ?? m.name, facts.has(m.name) && inWords(facts.get(m.name)!)].filter(Boolean).join('\n')} onClick={() => { if (!isChosen) choose({ [model!.id]: usualOf(m) }); close(); }}>
              <span className="vn-md-row-main"><span className="vn-md-row-name">{m.name}</span>{isChosen && tier && <span className="vn-md-row-tier">{tier}</span>}</span>
              {isChosen && <Check size={13} className="vn-hm-check" />}
            </button>
            {choices.length > 1 && <button type="button" className="choices-more" aria-label={`Effort of ${m.name}`} aria-expanded={isWide} onClick={() => setEfforts(isWide ? null : m.name)}><ChevronRight size={13} className="vn-md-chevron" /></button>}
          </div>
          {isWide && (
            <div className="choices-efforts" role="group" aria-label={`Effort of ${m.name}`}>
              {choices.map((c) => <button key={c.key} type="button" role="menuitemradio" aria-checked={c.isNow} className="vn-md-flyout-item" data-selected={c.isNow} onClick={() => { choose(c.pick); close(); }}>{c.label}</button>)}
            </div>
          )}
        </div>
      );
    };

    return (
      <div className="vn-dual-picker choices" data-refused={Boolean(refused)} title={refused ? `${refused.name}: ${refused.refused}` : undefined}>
        {!chat && (agents.length > 1 || loginsOf(agent.id).length > 0) && <AgentPicker agents={agents} agent={agent} onChoose={chooseAgent} />}
        <div className="vn-hm-wrap" ref={ref}>
          <button type="button" className="vn-hm-trigger" data-open={isOpen} aria-expanded={isOpen} aria-label={`Model: ${name}`} title={[agent.title, login].filter(Boolean).join(' · ')} onClick={() => setOpen(!isOpen)}>
            {chat && <span className="choices-agent" title={[agent.title, login].filter(Boolean).join(' · ')}><AgentMark agent={agent} size={13} /></span>}
            {isAsking && !chosen && <Loader2 size={13} className="vn-hm-spin" aria-hidden="true" />}
            <span className="vn-hm-trigger-model">{name}</span>
            {tier && tier !== 'Default' && <span className="vn-hm-trigger-tier">{tier}</span>}
            {modeNow && <span className="vn-hm-trigger-mode">({modeNow.name})</span>}
            <ChevronDown size={11} className="vn-hm-trigger-caret" />
          </button>
          {isOpen && (
            <div ref={keepInView} className="vn-hm-popover vn-model-menu" data-dir="up" role="menu" aria-label="Model">
              <div className="vn-md-header">
                <span>Model</span>
                <button type="button" className="vn-md-refresh-btn" aria-label="Ask again" title="Ask again" disabled={isAsking} onClick={() => ask(id!)}><RotateCw size={12} className={isAsking ? 'vn-hm-spin' : undefined} /></button>
              </div>
              {error && <div className="choices-error" role="alert">{error}</div>}
              {isAsking && models.length === 0 && <div className="vn-hm-skeleton-wrap"><div className="vn-hm-skeleton-label"><Loader2 size={11} className="vn-hm-spin" /><span>Asking {agent.title}…</span></div></div>}
              {!isAsking && !error && models.length === 0 && <div className="choices-none">{agent.title} offers nothing to choose.</div>}
              <div className="vn-md-list">
                {models.filter((m) => !m.isOld).map(row)}
                {models.some((m) => m.isOld) && (
                  <div className="vn-hm-older">
                    <button type="button" className="vn-hm-older-toggle" aria-expanded={showOld} onClick={() => setShowOld(!showOld)}><span>Older models ({models.filter((m) => m.isOld).length})</span>{showOld ? <ChevronUp size={12} /> : <ChevronDown size={12} />}</button>
                    {showOld && models.filter((m) => m.isOld).map(row)}
                  </div>
                )}
              </div>
              {chosen && facts.has(chosen.name) && <p className="choices-facts" title="From models.dev. Prices are for a million tokens over the API">{chosen.name.replace(/\s*\(recommended\)\s*/i, '')}: {inWords(facts.get(chosen.name)!)}</p>}
              {chat && others.length > 0 && !['working', 'asks'].includes(statusOf(chat)) && (
                <div className="vn-md-modes">
                  <button type="button" className="vn-hm-older-toggle" aria-expanded={showOthers} title="It is told the end of what was said" onClick={() => setShowOthers(!showOthers)}><span>Go on with another agent</span>{showOthers ? <ChevronUp size={12} /> : <ChevronDown size={12} />}</button>
                  {showOthers && others.map((a) => (
                    <button key={a.id} type="button" role="menuitem" className="vn-md-row" onClick={() => void v.base.call('chats.change-agent', { chat: chat.id, agent: a.id }).then(close, (e: Error) => setError(e.message))}>
                      <span className="vn-md-row-main"><AgentMark agent={a} size={14} /><span className="vn-md-row-name">{a.title}</span></span>
                    </button>
                  ))}
                </div>
              )}
              {mode && mode.choices.length > 1 && (
                <div className="vn-md-modes">
                  <button type="button" className="vn-hm-older-toggle" aria-expanded={showModes} onClick={() => setShowModes(!showModes)}><span>Permission mode: {modeNow?.name ?? '–'}</span>{showModes ? <ChevronUp size={12} /> : <ChevronDown size={12} />}</button>
                  {showModes && (
                    <div className="vn-md-mode-list">
                      {mode.choices.map((c) => (
                        <button key={c.id} type="button" role="menuitemradio" aria-checked={c === modeNow} className="vn-md-row" data-selected={c === modeNow} onClick={() => { choose({ [mode.id]: c.id }); close(); }}>
                          <span className="choices-mode"><span className="vn-md-row-name">{c.name}</span>{c.about && <small>{c.about}</small>}</span>
                          {c === modeNow && <Check size={13} className="vn-hm-check" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }
  v.add(ComposerFooter, View);
});
