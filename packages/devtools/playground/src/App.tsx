import { useState } from 'react';

function CrashableWidget({ shouldCrash }: { shouldCrash: boolean }) {
  if (shouldCrash) {
    throw new Error('Simulated fatal React render crash in host app!');
  }
  return (
    <p className="demo-muted">
      Host React tree is healthy. Click <strong>Crash React App</strong> to verify that
      the Claude Code DevTools iframe &amp; session stay alive.
    </p>
  );
}

function PricingCard({ plan, price }: { plan: string; price: string }) {
  const [selected, setSelected] = useState(false);

  return (
    <article
      className="demo-card"
      data-plan={plan.toLowerCase()}
      data-selected={selected}
    >
      <div className="demo-card-head">
        <h3>{plan}</h3>
        <span className="demo-price">{price}</span>
      </div>
      <p className="demo-muted">
        Pick this card with DevTools &rarr; <strong>Pick element</strong> and ask Claude
        to inspect or restyle it.
      </p>
      <button
        type="button"
        className="demo-btn"
        onClick={() => setSelected((v) => !v)}
      >
        {selected ? 'Selected ✓' : 'Select plan'}
      </button>
    </article>
  );
}

export function App() {
  const [count, setCount] = useState(0);
  const [shouldCrash, setShouldCrash] = useState(false);

  return (
    <main className="demo-page">
      <header className="demo-header">
        <span className="demo-badge">Vite DevTools Prototype</span>
        <h1>Claude Code in Vite DevTools</h1>
        <p className="demo-lead">
          Open the <strong>Vite DevTools</strong> dock at the bottom of the page and
          select the <strong>Claude Code</strong> tab to chat with a background{' '}
          <code>claude</code> process in an isolated iframe.
        </p>
      </header>

      <section className="demo-grid">
        <div className="demo-card" id="counter-widget">
          <h2>Interactive Counter</h2>
          <p className="demo-counter-value">{count}</p>
          <div className="demo-row">
            <button
              type="button"
              className="demo-btn"
              onClick={() => setCount((c) => c - 1)}
            >
              -1
            </button>
            <button
              type="button"
              className="demo-btn demo-btn-primary"
              onClick={() => setCount((c) => c + 10)}
            >
              +10
            </button>
            <button
              type="button"
              className="demo-btn demo-btn-primary"
              onClick={() => setCount((c) => c + 10000)}
            >
              +10000
            </button>
          </div>
        </div>

        <PricingCard plan="Pro Workspace" price="$24/mo" />

        <div className="demo-card demo-card-danger" id="isolation-test">
          <h2>Isolation Stress Test</h2>
          <CrashableWidget shouldCrash={shouldCrash} />
          <div className="demo-row">
            <button
              type="button"
              className="demo-btn demo-btn-danger"
              onClick={() => setShouldCrash(true)}
            >
              Crash React App
            </button>
            <button
              type="button"
              className="demo-btn"
              onClick={() => window.location.reload()}
            >
              Reload Page
            </button>
          </div>
        </div>
      </section>
    </main>
  );
}
