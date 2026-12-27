import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

export interface AgentCommand {
  command: string;
  args: string[];
  cwd: string;
  /** On top of the environment of the program. Null takes a variable away: a key in it would be the login of somebody else. */
  env?: Record<string, string | null>;
}

/** A line the agent wrote, or its end. Counted from 1. */
export interface AgentLine {
  seq: number;
  line?: string;
  gone?: string;
}

/**
 * The processes of the agents. In the desktop the program holds them, so that they outlive the core; in a dev
 * server they live where the core does. Every call may be repeated: a core that takes over does not know which
 * of the last ones have arrived.
 */
export interface Agents {
  start(run: string, command: AgentCommand): Promise<void>;
  /** The same `nth` is written once. */
  write(run: string, nth: number, line: string): Promise<void>;
  stop(run: string): Promise<void>;
  has(run: string): Promise<boolean>;
  /** Everything after `after`, also what was written before this call. */
  follow(run: string, after: number, on: (line: AgentLine) => void): Promise<() => void>;
  /** Up to here everything is in the journal and may be forgotten. */
  seen(run: string, seq: number): void;
}

interface Run {
  child: ChildProcessWithoutNullStreams;
  lines: AgentLine[];
  last: number;
  written: number;
  followers: Set<(line: AgentLine) => void>;
}

export class AgentProcesses implements Agents {
  private readonly runs = new Map<string, Run>();

  async start(id: string, { command, args, cwd, env }: AgentCommand): Promise<void> {
    if (this.runs.has(id)) return;
    const all = Object.fromEntries(Object.entries({ ...process.env, ...env }).filter(([, value]) => value !== null)) as NodeJS.ProcessEnv;
    const child = spawn(command, args, { cwd, env: all, stdio: ['pipe', 'pipe', 'pipe'] });
    const run: Run = { child, lines: [], last: 0, written: 0, followers: new Set() };
    this.runs.set(id, run);
    const tell = (line: Omit<AgentLine, 'seq'>) => {
      const next = { seq: ++run.last, ...line };
      run.lines.push(next);
      for (const follower of run.followers) follower(next);
    };
    let rest = '';
    let errors = '';
    let over = false;
    const gone = (reason: string) => {
      if (over) return;
      over = true;
      tell({ gone: `${reason}${errors.trim() ? `: ${errors.trim()}` : ''}` });
    };
    child.stdin.on('error', () => {});
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop()!;
      for (const line of lines) if (line.trim()) tell({ line });
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (errors = (errors + chunk).slice(-2000)));
    child.on('error', (error) => gone(error.message));
    child.on('close', (code, signal) => gone(`The agent has ended (${code ?? signal})`));
  }

  async write(id: string, nth: number, line: string): Promise<void> {
    const run = this.runs.get(id);
    if (!run || nth <= run.written) return;
    run.written = nth;
    run.child.stdin.write(`${line}\n`);
  }

  async stop(id: string): Promise<void> {
    const run = this.runs.get(id);
    this.runs.delete(id);
    if (!run) return;
    run.child.kill();
    const timer = setTimeout(() => run.child.kill('SIGKILL'), 2_000);
    timer.unref();
    run.child.once('exit', () => clearTimeout(timer));
  }

  async has(id: string): Promise<boolean> {
    return this.runs.has(id);
  }

  async follow(id: string, after: number, on: (line: AgentLine) => void): Promise<() => void> {
    const run = this.runs.get(id);
    if (!run) return () => {};
    for (const line of run.lines) if (line.seq > after) on(line);
    run.followers.add(on);
    return () => void run.followers.delete(on);
  }

  seen(id: string, seq: number): void {
    const run = this.runs.get(id);
    if (!run) return;
    run.lines = run.lines.filter((line) => line.seq > seq);
    if (run.child.exitCode !== null && run.lines.length === 0) this.runs.delete(id);
  }

  stopAll(): void {
    for (const id of [...this.runs.keys()]) void this.stop(id);
  }
}
