import { useEffect, useState } from 'react';
import { defineTool } from 'virtual:vibeness-web-sdk';

type HarnessState = 'ready' | 'signed-out' | 'missing';

interface WorldState {
  active: 'real' | 'fake';
  scenario: string;
  scenarios: Array<{ name: string; title: string; description: string }>;
  fake: {
    harnesses: Record<string, HarnessState>;
    settings: { agentDelayMs: number; agentStartError: string | null };
  } | null;
}

const HARNESS_LABELS: Record<string, string> = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity' };
const NEXT_STATE: Record<HarnessState, HarnessState> = {
  ready: 'signed-out',
  'signed-out': 'missing',
  missing: 'ready',
};

export default defineTool({
  id: 'world',
  title: 'World',
  description: 'Switch Vibeness between real and fake data. This chat stays in the real world.',
  category: 'Vibeness',
  slot: 'above-composer',
  expandable: true,
  render(ctx) {
    const { Button, Row, Badge } = ctx.ui;
    const [state, setState] = useState<WorldState | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
      const load = () =>
        fetch('/__world/state')
          .then((r) => r.json())
          .then(setState, () => setError('The world gateway is not running'));
      void load();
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

    return (
      // Pinned tools sit in a row that scrolls sideways; the limit makes the buttons wrap instead.
      <div style={{ display: 'grid', gap: 8, maxWidth: 'calc(100vw - 88px)' }}>
        <Row gap={6}>
          {choice('Real', active === 'real', () => void post('use', { world: 'real' }))}
          {choice('Fake', active === 'fake', () => void post('use', { world: 'fake' }))}
          {active === 'fake' && choice('Reset', false, () => void post('reset', {}))}
        </Row>
        {active === 'fake' && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {scenarios.map((s) =>
              choice(s.title, s.name === scenario, () => void post('use', { world: 'fake', scenario: s.name }), s.name),
            )}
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
        {error && <Badge tone="danger">{error}</Badge>}
      </div>
    );
  },
});
