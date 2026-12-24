import { useEffect, useState } from 'react';
import { defineTool } from 'virtual:vibeness-web-sdk';

type HarnessState = 'ready' | 'signed-out' | 'missing';

interface Scenario {
  name: string;
  title: string;
  description: string;
}

interface WorldState {
  active: 'real' | 'fake';
  scenario: string;
  scenarios: Scenario[];
  core?: { code: 'current' | 'waiting' | 'broken'; detail: string | null };
  fake: {
    harnesses: Record<string, HarnessState>;
    settings: { agentDelayMs: number; agentStartError: string | null };
  } | null;
}

const HARNESS_LABELS: Record<string, string> = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity' };
const CODE = {
  current: { tone: 'success', label: 'Runs your code' },
  waiting: { tone: 'warn', label: 'New code waits' },
  broken: { tone: 'danger', label: 'New code is broken' },
} as const;
const NEXT_STATE: Record<HarnessState, HarnessState> = {
  ready: 'signed-out',
  'signed-out': 'missing',
  missing: 'ready',
};

const text = {
  title: { fontSize: 12.5, fontWeight: 500, color: 'var(--text-primary)' },
  hint: { fontSize: 11, lineHeight: 1.35, color: 'var(--text-muted)' },
} as const;

// Every change of the data loads the page again, and this panel with it.
const inSandbox = (() => {
  try {
    return window.parent.document.documentElement.dataset.world === 'fake';
  } catch {
    return false;
  }
})();

export default defineTool({
  id: 'world',
  title: 'Vibeness in development',
  description: 'Restart parts of Vibeness, or try it with test data in a sandbox. This chat goes on meanwhile.',
  category: 'Vibeness',
  slot: 'dock',
  slotLabel: inSandbox ? 'Sandbox' : 'Dev',
  slotTone: inSandbox ? 'warn' : undefined,
  expandable: true,
  render(ctx) {
    const { Button, Row, Badge } = ctx.ui;
    const [state, setState] = useState<WorldState | null>(null);
    const [choosing, setChoosing] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [confirmUi, setConfirmUi] = useState(false);

    useEffect(() => {
      fetch('/__world/state')
        .then((r) => r.json())
        .then(setState, () => setError('The development server does not answer'));
      const onWorld = (data: { state: WorldState }) => setState(data.state);
      import.meta.hot?.on('vibeness:world', onWorld);
      return () => import.meta.hot?.off('vibeness:world', onWorld);
    }, []);

    const post = async (action: string, body: unknown) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(`/__world/${action}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        ctx.log(action, body);
        setState(data);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    };

    if (!state) return <span>{error ?? 'Loading…'}</span>;
    const { active, scenario, scenarios, fake } = state;
    const isSandbox = active === 'fake';
    const choice = (label: string, selected: boolean, onClick: () => void, key = label) => (
      <Button key={key} variant={selected ? 'primary' : 'default'} disabled={busy} onClick={onClick}>
        {label}
      </Button>
    );

    if (choosing) {
      return (
        <div style={{ display: 'grid', gap: 8, maxWidth: 'calc(100vw - 88px)' }}>
          <Row gap={6}>{choice('← Back', false, () => setChoosing(false))}</Row>
          <span style={text.hint}>Test data in a separate place. Your chats stay untouched.</span>
          <div role="group" aria-label="Sandboxes" style={{ display: 'grid' }}>
            {scenarios.map((s) => (
              <button
                key={s.name}
                type="button"
                disabled={busy}
                aria-current={isSandbox && s.name === scenario}
                onClick={() => void post('use', { world: 'fake', scenario: s.name })}
                style={{
                  display: 'grid',
                  gap: 1,
                  padding: '6px 0',
                  border: 'none',
                  borderTop: '1px solid var(--border)',
                  background: 'transparent',
                  textAlign: 'left',
                  font: 'inherit',
                  cursor: 'pointer',
                }}
              >
                <span style={{ ...text.title, display: 'flex', gap: 6, alignItems: 'baseline' }}>
                  {s.title}
                  {isSandbox && s.name === scenario && <span style={{ ...text.hint, color: 'var(--accent)' }}>open</span>}
                </span>
                <span style={text.hint}>{s.description}</span>
              </button>
            ))}
          </div>
          {error && <Badge tone="danger">{error}</Badge>}
        </div>
      );
    }

    return (
      <div style={{ display: 'grid', gap: 10, maxWidth: 'calc(100vw - 88px)' }}>
        {isSandbox && (
          <div style={{ display: 'grid', gap: 6 }}>
            <span style={text.title}>Sandbox: {scenarios.find((s) => s.name === scenario)?.title ?? scenario}</span>
            <Row gap={6}>
              {choice('← Back to my data', true, () => void post('use', { world: 'real' }))}
              {choice('Start over', false, () => void post('reset', {}))}
            </Row>
          </div>
        )}

        {state.core && (
          <div style={{ display: 'grid', gap: 6 }}>
            <Row gap={6}>
              <Badge tone={CODE[state.core.code].tone}>{CODE[state.core.code].label}</Badge>
            </Row>
            {state.core.detail && <span style={{ ...text.hint, overflowWrap: 'anywhere' }}>{state.core.detail}</span>}
            <Row gap={6}>
              {choice('Reload window', false, () => ctx.page.reload())}
              {choice(state.core.code === 'waiting' ? 'Restart core now' : 'Restart core', false, () => void post('restart', { part: 'core' }))}
              {choice(confirmUi ? 'Ends this answer. Sure?' : 'Restart DevTools', false, () => {
                if (confirmUi) void post('restart', { part: 'ui' });
                setConfirmUi(!confirmUi);
              }, 'ui')}
            </Row>
          </div>
        )}

        {active === 'fake' && ctx.expanded && fake && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {Object.entries(fake.harnesses).map(([id, status]) =>
                choice(`${HARNESS_LABELS[id] ?? id}: ${status}`, false, () => void post('harness', { id, state: NEXT_STATE[status] }), id),
              )}
            </div>
            <Row gap={6}>
              {[0, 500, 3000].map((ms) =>
                choice(ms ? `Delay ${ms} ms` : 'No delay', fake.settings.agentDelayMs === ms, () => void post('settings', { agentDelayMs: ms })),
              )}
              {choice('Agent fails to start', Boolean(fake.settings.agentStartError), () =>
                void post('settings', { agentStartError: fake.settings.agentStartError ? null : 'Fake startup failure' }),
              )}
            </Row>
          </>
        )}
        <button
          type="button"
          onClick={() => setChoosing(true)}
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            padding: '8px 0 0',
            border: 'none',
            borderTop: '1px solid var(--border)',
            background: 'transparent',
            color: 'var(--text-secondary)',
            font: 'inherit',
            fontSize: 12,
            cursor: 'pointer',
          }}
        >
          {isSandbox ? 'Another sandbox…' : 'Open a sandbox…'}
          <span aria-hidden="true">›</span>
        </button>
        {error && <Badge tone="danger">{error}</Badge>}
      </div>
    );
  },
});
