import * as React from 'react';
import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react';
import * as ReactJsxRuntime from 'react/jsx-runtime';
import { createRoot } from 'react-dom/client';
import { DevToolsChatApp } from './App';
import * as WebSdk from './web-sdk';
import './styles.css';

// Expose the panel's bundled React 19 + SDK so `.vibeness/web-devtools/*.tool.tsx` files
// work in ANY host project (Vue, Svelte, Solid, Vanilla, React 18/19) with zero peer deps.
(window as unknown as Record<string, unknown>).__VIBENESS_WEB_RUNTIME__ = {
  React,
  jsxRuntime: ReactJsxRuntime,
  sdk: WebSdk,
};

interface ErrorBoundaryState {
  error: Error | null;
}

class ChatErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[AgentChat] render error:', error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            padding: '16px',
            color: '#f87171',
            fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
            fontSize: '12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <strong>Agent Chat UI error</strong>
          <pre style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{this.state.error.message}</pre>
          <button
            type="button"
            onClick={() => this.setState({ error: null })}
            style={{
              alignSelf: 'flex-start',
              padding: '5px 10px',
              borderRadius: '6px',
              border: '1px solid #3d3d4a',
              background: '#18181d',
              color: '#f4f4f5',
              cursor: 'pointer',
            }}
          >
            Retry
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('devtools-root')!).render(
  <StrictMode>
    <ChatErrorBoundary>
      <DevToolsChatApp />
    </ChatErrorBoundary>
  </StrictMode>,
);
