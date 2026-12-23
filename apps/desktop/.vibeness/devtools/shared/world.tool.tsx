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
  current: { tone: 'success', label: 'runs your code' },
  waiting: { tone: 'warn', label: 'new code waits' },
  broken: { tone: 'danger', label: 'new code is broken' },
} as const;
const NEXT_STATE: Record<HarnessState, HarnessState> = {
  ready: 'signed-out',
  'signed-out': 'missing',
  missing: 'ready',
};

const text = {
  title: { fontSize: 12.5, fontWeight: 500, color: 'var(--text-primary)' },
  hint: { fontSize: 11, lineHeight: 1.35, color: 'var(--text-muted)' },
  // Descriptions are kept to two lines, so the list fits the small popover of the chip.
  clamp: { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' },
} as const;

/**
 * A select whose options have a description under the title. A plain function, not a component:
 * a component at the top of a tool file makes Vite add Fast Refresh code, which tools cannot run.
 */
function scenarioPicker({
  scenarios,
  value,
  current,
  disabled,
  open,
  setOpen,
  onChange,
}: {
  scenarios: Scenario[];
  value: string;
  current: string | null;
  disabled: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  onChange: (name: string) => void;
}) {
  const selected = scenarios.find((s) => s.name === value) ?? scenarios[0];
  const box = {
    width: '100%',
    boxSizing: 'border-box',
    border: '1px solid var(--border-strong)',
    borderRadius: 8,
    background: 'var(--bg-canvas)',
  } as const;

  if (open) {
    return (
      <div role="listbox" aria-label="Fake data" style={{ ...box, padding: 3, maxHeight: 'min(236px, 30vh)', overflowY: 'auto' }}>
        {scenarios.map((s) => {
          const isSelected = s.name === value;
          return (
            <button
              key={s.name}
              type="button"
              role="option"
              aria-selected={isSelected}
              onClick={() => {
                onChange(s.name);
                setOpen(false);
              }}
              style={{
                display: 'grid',
                gap: 1,
                width: '100%',
                padding: '6px 8px',
                border: 'none',
                borderRadius: 6,
                textAlign: 'left',
                font: 'inherit',
                cursor: 'pointer',
                background: isSelected ? 'var(--bg-elevated)' : 'transparent',
              }}
            >
              <span style={{ ...text.title, display: 'flex', gap: 6, alignItems: 'baseline' }}>
                {s.title}
                {s.name === current && <span style={{ ...text.hint, color: 'var(--accent)' }}>open</span>}
              </span>
              <span style={{ ...text.hint, ...text.clamp }}>{s.description}</span>
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div style={{ display: 'grid', gap: 4 }}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
        style={{
          ...box,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '6px 10px',
          textAlign: 'left',
          font: 'inherit',
          cursor: 'pointer',
        }}
      >
        <span style={{ flex: 1, minWidth: 0, display: 'grid', gap: 1 }}>
          <span style={text.title}>{selected?.title}</span>
          <span style={{ ...text.hint, ...text.clamp }}>{selected?.description}</span>
        </span>
        <span aria-hidden="true" style={{ color: 'var(--text-muted)', fontSize: 10 }}>
          ▼
        </span>
      </button>
    </div>
  );
}

export default defineTool({
  id: 'world',
  title: 'World',
  description: 'Switch Vibeness between real and fake data. This chat stays in the real world.',
  category: 'Vibeness',
  slot: 'dock',
  slotLabel: 'World',
  expandable: true,
  render(ctx) {
    const { Button, Row, Badge } = ctx.ui;
    const [state, setState] = useState<WorldState | null>(null);
    const [picked, setPicked] = useState<string | null>(null);
    const [pickerOpen, setPickerOpen] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [confirmUi, setConfirmUi] = useState(false);

    useEffect(() => {
      fetch('/__world/state')
        .then((r) => r.json())
        .then(setState, () => setError('The world gateway is not running'));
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
    const choice = (label: string, selected: boolean, onClick: () => void, key = label) => (
      <Button key={key} variant={selected ? 'primary' : 'default'} disabled={busy} onClick={onClick}>
        {label}
      </Button>
    );

    const target = picked ?? scenario;
    const isOpen = active === 'fake' && target === scenario;
    const run = () => {
      // Running the open scenario again builds it from scratch.
      void (isOpen ? post('reset', {}) : post('use', { world: 'fake', scenario: target }));
    };

    return (
      <div style={{ display: 'grid', gap: 10, maxWidth: 'calc(100vw - 88px)' }}>
        <Row gap={6}>
          {choice('Real', active === 'real', () => void post('use', { world: 'real' }))}
          {choice('Fake', active === 'fake', () => void post('use', { world: 'fake' }))}
        </Row>

        {state.core && (
          <div style={{ display: 'grid', gap: 6 }}>
            <Row gap={6}>
              <span style={text.title}>Core</span>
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

        <div style={{ display: 'grid', gap: 6 }}>
          <span style={{ ...text.hint, textTransform: 'uppercase', letterSpacing: '0.04em' }}>Fake data</span>
          {scenarioPicker({
            scenarios,
            value: target,
            current: active === 'fake' ? scenario : null,
            disabled: busy,
            open: pickerOpen,
            setOpen: setPickerOpen,
            onChange: setPicked,
          })}
          {!pickerOpen && (
            <Button variant="primary" disabled={busy} onClick={run}>
              {busy ? 'Running…' : isOpen ? 'Run again' : 'Run'}
            </Button>
          )}
        </div>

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
        {error && <Badge tone="danger">{error}</Badge>}
      </div>
    );
  },
});
