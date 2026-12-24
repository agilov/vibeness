import { ArrowLeft, ArrowRight, Check, Copy, Loader2, Search, TerminalSquare } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import type { CliSessionSummary, ProviderStatus, ThreadSummary } from '../../server/types';
import { apiFetch } from '../api';
import { Button, Checkbox } from '@vibeness/ui/primitives';
import { HarnessTileGlyph } from './HarnessesPage';

const HARNESS_IDS = ['claude', 'codex', 'agy'];

const HARNESS_PITCH: Record<string, { vendor: string; pitch: string }> = {
  claude: { vendor: 'Anthropic', pitch: 'Strong at long, careful changes across a codebase.' },
  codex: { vendor: 'OpenAI', pitch: 'Fast edits and reviews, works with your ChatGPT plan.' },
  agy: { vendor: 'Google', pitch: 'Gemini models with a generous free tier.' },
};

/** Above this many sessions the import list gets a search field. */
const SEARCH_THRESHOLD = 10;

type Step =
  | { id: 'loading' }
  | { id: 'choose' }
  | { id: 'detected' }
  | { id: 'setup'; then: 'import' | 'done' }
  | { id: 'import' }
  | { id: 'done'; imported: number };

export interface OnboardingWizardProps {
  providers: ProviderStatus[];
  threads: ThreadSummary[];
  preferredProviderId: string;
  onRefreshProviders: () => void;
  onRunInTerminal: (command: string) => void;
  setupTerminal: ReactNode;
  onImported: (threads: ThreadSummary[]) => void;
  /** Called once at the end; `tour` is true when the person asked for the feature tour. */
  onFinish: (harnessId: string, tour: boolean) => void;
}

function relTime(ts: number): string {
  const mins = Math.floor(Math.max(0, Date.now() - ts) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return days === 1 ? 'yesterday' : `${days} days ago`;
  return `${Math.floor(days / 30)} mo ago`;
}

function folderName(p: string): string {
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/);
  return parts[parts.length - 1] || p;
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

function CommandLine({
  command,
  onRun,
}: {
  command: string;
  onRun: (command: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="vn-onb-cmd">
      <code>{command}</code>
      <button
        type="button"
        className="vn-onb-cmd-btn"
        aria-label={`Copy ${command}`}
        title="Copy"
        onClick={() => {
          void navigator.clipboard?.writeText(command).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? <Check size={13} /> : <Copy size={13} />}
      </button>
      <Button size="sm" variant="secondary" onClick={() => onRun(command)}>
        <TerminalSquare size={13} />
        Run
      </Button>
    </div>
  );
}

export function OnboardingWizard({
  providers,
  threads,
  preferredProviderId,
  onRefreshProviders,
  onRunInTerminal,
  setupTerminal,
  onImported,
  onFinish,
}: OnboardingWizardProps) {
  const builtins = useMemo(
    () =>
      HARNESS_IDS.map((id) => providers.find((p) => p.id === id)).filter(
        (p): p is ProviderStatus => Boolean(p),
      ),
    [providers],
  );
  const installed = builtins.filter((p) => p.installed);

  const [sessions, setSessions] = useState<CliSessionSummary[] | null>(null);
  const [step, setStep] = useState<Step>({ id: 'loading' });
  const [harnessId, setHarnessId] = useState<string | null>(null);
  const [history, setHistory] = useState<Step[]>([]);
  // Fixed when the wizard starts, so the progress bar does not jump while a harness gets installed.
  const [flow, setFlow] = useState<'new' | 'existing'>('existing');

  const go = (next: Step) => {
    setHistory((h) => [...h, step]);
    setStep(next);
  };
  const back = () => {
    setHistory((h) => {
      const prev = h[h.length - 1];
      if (prev) setStep(prev);
      return h.slice(0, -1);
    });
  };

  useEffect(() => {
    let cancelled = false;
    apiFetch('/cli-sessions')
      .then((r) => (r.ok ? r.json() : { sessions: [] }))
      .then(
        (d: { sessions?: CliSessionSummary[] }) => !cancelled && setSessions(d.sessions ?? []),
        () => !cancelled && setSessions([]),
      );
    return () => {
      cancelled = true;
    };
  }, []);

  // When each harness was last used: its CLI sessions and chats already in Vibeness.
  const lastUsed = useMemo(() => {
    const at: Record<string, number> = {};
    for (const s of sessions ?? []) at[s.providerId] = Math.max(at[s.providerId] ?? 0, s.updatedAt);
    for (const t of threads) {
      if (t.messageCount > 0) at[t.providerId] = Math.max(at[t.providerId] ?? 0, t.updatedAt);
    }
    return at;
  }, [sessions, threads]);

  // Decide the first step once both the harnesses and the sessions are known.
  useEffect(() => {
    if (step.id !== 'loading' || sessions === null || builtins.length === 0) return;
    if (installed.length === 0) {
      setFlow('new');
      setStep({ id: 'choose' });
      return;
    }
    const ranked = [...installed].sort(
      (a, b) =>
        (lastUsed[b.id] ?? 0) - (lastUsed[a.id] ?? 0) ||
        Number(b.id === preferredProviderId) - Number(a.id === preferredProviderId) ||
        Number(b.health === 'ready') - Number(a.health === 'ready'),
    );
    setHarnessId(ranked[0].id);
    setStep({ id: 'detected' });
  }, [step.id, sessions, builtins.length, installed, lastUsed, preferredProviderId]);

  const harness = builtins.find((p) => p.id === harnessId) ?? null;
  const harnessSessions = useMemo(
    () =>
      (sessions ?? [])
        .filter((s) => s.providerId === harnessId && !s.alreadyImported)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [sessions, harnessId],
  );

  // While setting up, look for the harness becoming ready and move on by itself.
  const ready = harness?.health === 'ready';
  useEffect(() => {
    if (step.id !== 'setup' || ready) return;
    const timer = setInterval(onRefreshProviders, 2500);
    return () => clearInterval(timer);
  }, [step.id, ready, onRefreshProviders]);
  useEffect(() => {
    if (step.id !== 'setup' || !ready) return;
    const then = step.then;
    const timer = setTimeout(() => {
      setHistory([]);
      setStep(then === 'import' && harnessSessions.length > 0 ? { id: 'import' } : { id: 'done', imported: 0 });
    }, 900);
    return () => clearTimeout(timer);
  }, [step, ready, harnessSessions.length]);

  const visitedSetup = step.id === 'setup' || history.some((h) => h.id === 'setup');
  const stages: ReadonlyArray<readonly [label: string, step: Step['id']]> = [
    ['Agent', flow === 'new' ? 'choose' : 'detected'],
    ...(flow === 'new' || visitedSetup || (harness && harness.health !== 'ready')
      ? ([[harness?.installed && flow === 'existing' ? 'Sign in' : 'Set up', 'setup']] as const)
      : []),
    ...(flow === 'existing' && harnessSessions.length > 0 ? ([['Import', 'import']] as const) : []),
    ['Done', 'done'],
  ];
  const stageIndex = Math.max(0, stages.findIndex(([, id]) => id === step.id));

  return (
    <div className="vn-onb" data-step={step.id}>
      <div className="vn-onb-glow" aria-hidden="true" />
      <div className="vn-onb-frame">
        <ol className="vn-onb-stages" aria-label="Setup progress">
          {stages.map(([label], i) => (
            <li key={label} data-state={i < stageIndex ? 'done' : i === stageIndex ? 'current' : 'todo'}>
              <span className="vn-onb-stage-dot">{i < stageIndex ? <Check size={10} strokeWidth={3} /> : i + 1}</span>
              {label}
            </li>
          ))}
        </ol>

        <div className="vn-onb-panel" key={step.id}>
          {step.id === 'loading' && (
            <div className="vn-onb-loading" role="status">
              <Loader2 size={18} className="ds-spin" />
              Looking for agents on this computer…
            </div>
          )}

          {step.id === 'choose' && (
            <>
              <header className="vn-onb-head">
                <h1>Pick an agent to work with</h1>
                <p>
                  Vibeness runs coding agents that live on your computer. None is installed yet — choose
                  one and we’ll set it up in a minute. You can add the others later.
                </p>
              </header>
              <div className="vn-onb-tiles">
                {builtins.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className="vn-onb-tile"
                    onClick={() => {
                      setHarnessId(p.id);
                      go({ id: 'setup', then: 'done' });
                    }}
                  >
                    <span className="vn-onb-tile-glyph">
                      <HarnessTileGlyph id={p.id} size={22} />
                    </span>
                    <span className="vn-onb-tile-name">{p.name}</span>
                    <span className="vn-onb-tile-vendor">{HARNESS_PITCH[p.id]?.vendor}</span>
                    <span className="vn-onb-tile-pitch">{HARNESS_PITCH[p.id]?.pitch}</span>
                    <span className="vn-onb-tile-cta">
                      Set up <ArrowRight size={13} />
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}

          {step.id === 'detected' && harness && (
            <>
              <header className="vn-onb-head">
                <span className="vn-onb-hero-glyph">
                  <HarnessTileGlyph id={harness.id} size={28} />
                </span>
                <h1>You’re using {harness.name}</h1>
                <p>
                  {lastUsed[harness.id]
                    ? `Your last session was ${relTime(lastUsed[harness.id])}. `
                    : ''}
                  {harnessSessions.length > 0
                    ? `We found ${plural(harnessSessions.length, 'session')} you can bring over — they’ll keep syncing with the terminal.`
                    : harness.health === 'ready'
                      ? 'It’s ready to go.'
                      : 'It needs a quick sign-in first.'}
                </p>
              </header>

              {installed.length > 1 && (
                <div className="vn-onb-switch" role="radiogroup" aria-label="Agent">
                  {installed.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      role="radio"
                      aria-checked={p.id === harness.id}
                      className="vn-onb-switch-item"
                      onClick={() => setHarnessId(p.id)}
                    >
                      <HarnessTileGlyph id={p.id} size={14} />
                      {p.name}
                      {lastUsed[p.id] ? <span className="vn-onb-muted">{relTime(lastUsed[p.id])}</span> : null}
                    </button>
                  ))}
                </div>
              )}

              <div className="vn-onb-actions">
                {harness.health !== 'ready' ? (
                  <Button variant="primary" size="lg" onClick={() => go({ id: 'setup', then: 'import' })}>
                    {harness.installed ? `Sign in to ${harness.name}` : `Set up ${harness.name}`}
                    <ArrowRight size={14} />
                  </Button>
                ) : harnessSessions.length > 0 ? (
                  <>
                    <Button variant="primary" size="lg" onClick={() => go({ id: 'import' })}>
                      Import sessions
                      <ArrowRight size={14} />
                    </Button>
                    <Button variant="ghost" size="lg" onClick={() => go({ id: 'done', imported: 0 })}>
                      Skip
                    </Button>
                  </>
                ) : (
                  <Button variant="primary" size="lg" onClick={() => go({ id: 'done', imported: 0 })}>
                    Continue
                    <ArrowRight size={14} />
                  </Button>
                )}
              </div>
            </>
          )}

          {step.id === 'setup' && harness && (
            <SetupStep harness={harness} onRunInTerminal={onRunInTerminal} onBack={back} />
          )}

          {step.id === 'import' && harness && (
            <ImportStep
              harness={harness}
              sessions={harnessSessions}
              onBack={history.length > 0 ? back : undefined}
              onSkip={() => go({ id: 'done', imported: 0 })}
              onImported={(nextThreads, count) => {
                onImported(nextThreads);
                go({ id: 'done', imported: count });
              }}
            />
          )}

          {step.id === 'done' && harness && (
            <>
              <header className="vn-onb-head">
                <span className="vn-onb-success" aria-hidden="true">
                  <Check size={26} strokeWidth={2.6} />
                </span>
                <h1>You’re all set</h1>
                <p>
                  {harness.name} is connected
                  {step.imported > 0 ? ` and ${plural(step.imported, 'session')} moved over` : ''}. Want a
                  one-minute tour of what’s where?
                </p>
              </header>
              <div className="vn-onb-actions">
                <Button variant="primary" size="lg" autoFocus onClick={() => onFinish(harness.id, true)}>
                  Take the tour
                  <ArrowRight size={14} />
                </Button>
                <Button variant="ghost" size="lg" onClick={() => onFinish(harness.id, false)}>
                  Start working
                </Button>
              </div>
            </>
          )}
        </div>
        {step.id === 'setup' && setupTerminal && (
          <div className="vn-setup-terminal">{setupTerminal}</div>
        )}
      </div>
    </div>
  );
}

function SetupStep({
  harness,
  onRunInTerminal,
  onBack,
}: {
  harness: ProviderStatus;
  onRunInTerminal: (command: string) => void;
  onBack: () => void;
}) {
  const options = harness.installOptions?.length
    ? harness.installOptions
    : harness.installCommand
      ? [{ id: 'default', label: 'CLI', command: harness.installCommand }]
      : [];
  const [optionId, setOptionId] = useState(options[0]?.id);
  const option = options.find((o) => o.id === optionId) ?? options[0];
  const ready = harness.health === 'ready';

  return (
    <>
      <header className="vn-onb-head">
        <span className="vn-onb-hero-glyph">
          <HarnessTileGlyph id={harness.id} size={28} />
        </span>
        <h1>{harness.installed ? `Sign in to ${harness.name}` : `Set up ${harness.name}`}</h1>
        <p>Run the command{harness.installed ? '' : 's'} below. We’ll notice when it’s done and move on.</p>
      </header>

      <ol className="vn-onb-steps">
        <li data-state={harness.installed ? 'done' : 'current'}>
          <span className="vn-onb-step-dot">{harness.installed ? <Check size={11} strokeWidth={3} /> : 1}</span>
          <div className="vn-onb-step-body">
            <div className="vn-onb-step-title">
              Install
              {!harness.installed && options.length > 1 && (
                <span className="vn-onb-pills" role="tablist" aria-label="Install method">
                  {options.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      role="tab"
                      aria-selected={o.id === option?.id}
                      onClick={() => setOptionId(o.id)}
                    >
                      {o.label}
                    </button>
                  ))}
                </span>
              )}
            </div>
            {!harness.installed && option && <CommandLine command={option.command} onRun={onRunInTerminal} />}
          </div>
        </li>
        <li data-state={harness.loggedIn ? 'done' : harness.installed ? 'current' : 'todo'}>
          <span className="vn-onb-step-dot">{harness.loggedIn ? <Check size={11} strokeWidth={3} /> : 2}</span>
          <div className="vn-onb-step-body">
            <div className="vn-onb-step-title">Sign in</div>
            {harness.installed && !harness.loggedIn && harness.loginCommand && (
              <CommandLine command={harness.loginCommand} onRun={onRunInTerminal} />
            )}
          </div>
        </li>
      </ol>

      <div className="vn-onb-actions vn-onb-actions-split">
        <Button variant="ghost" onClick={onBack}>
          <ArrowLeft size={14} />
          Back
        </Button>
        <span className="vn-onb-waiting" role="status" aria-live="polite" data-ready={ready}>
          {ready ? (
            <>
              <Check size={13} strokeWidth={3} />
              {harness.accountLabel ? `Signed in as ${harness.accountLabel}` : 'Connected'}
            </>
          ) : (
            <>
              <span className="vn-onb-pulse" aria-hidden="true" />
              {harness.installed ? 'Waiting for sign-in…' : 'Waiting for the install…'}
            </>
          )}
        </span>
      </div>
    </>
  );
}

function ImportStep({
  harness,
  sessions,
  onBack,
  onSkip,
  onImported,
}: {
  harness: ProviderStatus;
  sessions: CliSessionSummary[];
  onBack?: () => void;
  onSkip: () => void;
  onImported: (threads: ThreadSummary[], count: number) => void;
}) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set(sessions.map((s) => s.externalSessionId)));
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return sessions;
    return sessions.filter((s) => `${s.title} ${s.cwd}`.toLowerCase().includes(q));
  }, [sessions, query]);
  const allVisibleSelected = visible.length > 0 && visible.every((s) => selected.has(s.externalSessionId));

  const toggle = (id: string, on: boolean) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const runImport = async () => {
    setBusy(true);
    setError(null);
    try {
      const items = sessions
        .filter((s) => selected.has(s.externalSessionId))
        .map((s) => ({ providerId: s.providerId, filePath: s.filePath, externalSessionId: s.externalSessionId }));
      const res = await apiFetch('/cli-sessions/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items }),
      });
      const data = (await res.json()) as { ok?: boolean; threads?: ThreadSummary[]; importedThreadIds?: string[]; error?: string };
      if (!res.ok || !data.ok) throw new Error(data.error || 'Import failed');
      onImported(data.threads ?? [], data.importedThreadIds?.length ?? items.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <>
      <header className="vn-onb-head vn-onb-head-left">
        <h1>Bring your {harness.name} sessions</h1>
        <p>
          Imported sessions show up in the sidebar and stay in sync: continue them here or in the terminal,
          whichever is at hand.
        </p>
      </header>

      <div className="vn-onb-list-tools">
        {sessions.length > SEARCH_THRESHOLD && (
          <label className="vn-onb-search">
            <Search size={14} />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${sessions.length} sessions`}
              aria-label="Search sessions"
            />
          </label>
        )}
        <Checkbox
          checked={allVisibleSelected}
          onCheckedChange={(on) =>
            setSelected((prev) => {
              const next = new Set(prev);
              for (const s of visible) {
                if (on) next.add(s.externalSessionId);
                else next.delete(s.externalSessionId);
              }
              return next;
            })
          }
          label={query ? 'Select found' : 'Select all'}
        />
      </div>

      <ul className="vn-onb-list" aria-label="Sessions">
        {visible.map((s) => (
          <li key={s.externalSessionId}>
            <Checkbox
              checked={selected.has(s.externalSessionId)}
              onCheckedChange={(on) => toggle(s.externalSessionId, on)}
              label={
                <span className="vn-onb-row">
                  <span className="vn-onb-row-title">{s.title || 'Untitled session'}</span>
                  <span className="vn-onb-row-meta">
                    {folderName(s.cwd)} · {plural(s.messageCount, 'message')} · {relTime(s.updatedAt)}
                  </span>
                </span>
              }
            />
          </li>
        ))}
        {visible.length === 0 && <li className="vn-onb-empty">Nothing matches “{query}”.</li>}
      </ul>

      {error && <p className="vn-onb-error">{error}</p>}

      <div className="vn-onb-actions vn-onb-actions-split">
        {onBack ? (
          <Button variant="ghost" onClick={onBack} disabled={busy}>
            <ArrowLeft size={14} />
            Back
          </Button>
        ) : (
          <span />
        )}
        <span className="vn-onb-actions-right">
          <Button variant="ghost" onClick={onSkip} disabled={busy}>
            Skip
          </Button>
          <Button variant="primary" onClick={() => void runImport()} disabled={selected.size === 0} loading={busy}>
            Import {plural(selected.size, 'session')}
          </Button>
        </span>
      </div>
    </>
  );
}
