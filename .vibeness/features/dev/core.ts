import { feature } from '@vibeness/sdk';

interface State {
  code: 'current' | 'waiting' | 'broken';
  version: string;
  trouble: string | null;
  sandbox: string | null;
}
/** What `app/scripts/dev.ts` leaves in its process, which is this one. Any other server in front of this project has none. */
interface Dev {
  state(): State;
  restart(): Promise<void>;
  renew(): void;
  sandbox(anew: boolean): Promise<string>;
}

export default feature((v) => {
  const dev = (globalThis as Record<symbol, unknown>)[Symbol.for('vibeness.dev')] as Dev | undefined;
  const now = v.state<State | null>('now', null);
  const look = () => {
    const next = dev?.state() ?? null;
    if (JSON.stringify(next) !== JSON.stringify(now.get())) now.set(next);
  };
  look();
  const timer = setInterval(look, 300);
  v.onStop(() => clearInterval(timer));
  const there = () => {
    if (!dev) throw new Error('This page is not from `bun run dev` of Vibeness');
    return dev;
  };
  v.action('restart', () => there().restart());
  v.action('renew', () => there().renew());
  v.action('sandbox', ({ anew }: { anew: boolean }) => there().sandbox(anew));
});
