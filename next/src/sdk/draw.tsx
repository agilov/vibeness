/** How what features add is drawn: one that fails shows that, and the rest of the window goes on. */
import { Component, type ComponentType, type ReactNode } from 'react';
import type { Entry } from './types.ts';

/** From any feature to the window, which knows them all. */
export const DRAWING_FAILED = 'vibeness:drawing-failed';
export interface DrawingFailed {
  feature: string;
  error: string;
}

/** After every action that a feature has asked its half in the core for, for whoever keeps account. */
export const CALLED = 'vibeness:called';
export interface Called {
  feature: string;
  action: string;
  args: unknown;
  result?: unknown;
  error?: string;
}

/** One entry of a point. If it fails, it shows that, and the rest of the window goes on. */
export class Guard extends Component<{ feature: string; children: ReactNode }, { error: string | null }> {
  override state = { error: null as string | null };
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
  override componentDidCatch(error: unknown) {
    const detail: DrawingFailed = { feature: this.props.feature, error: error instanceof Error ? error.message : String(error) };
    window.dispatchEvent(new CustomEvent(DRAWING_FAILED, { detail }));
  }
  override componentDidUpdate(before: { children: ReactNode }) {
    // Another version of the feature gets another chance.
    if (this.state.error && before.children !== this.props.children) this.setState({ error: null });
  }
  override render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div role="alert" className="vx-failed">
        <b>{this.props.feature}</b> {this.state.error}
      </div>
    );
  }
}

/** What fills a point with room for one. */
export function One<P extends object>({ entry, props }: { entry: Entry<ComponentType<P>> | null; props: P }) {
  if (!entry) return null;
  const { value: View, feature: id, key } = entry;
  return (
    <Guard key={key} feature={id}>
      <View {...props} />
    </Guard>
  );
}

/** On an element: which feature it is from. A right click on it offers to turn that feature off. */
export const OF = 'data-of-feature';

/** Everything in a point, in its order. Each stands in an element that says whose it is, and takes no part in the layout. */
export function All<P extends object>({ entries, props }: { entries: Array<Entry<ComponentType<P>>>; props: P }) {
  return entries.map((entry) => (
    <div key={entry.key} {...{ [OF]: entry.feature }} style={{ display: 'contents' }}>
      <One entry={entry} props={props} />
    </div>
  ));
}
