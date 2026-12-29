import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

export interface AgentCommand {
  command: string;
  args: string[];
  cwd: string;
  /** On top of the environment of the program. Null takes a variable away: a key in it would be the login of somebody else. */
  env?: Record<string, string | null>;
  /** In a terminal of this size: what it says comes as it is and not in lines, and only the last of it is kept. */
  terminal?: { cols: number; rows: number };
}

/** So many characters a terminal remembers, for whoever comes later. */
export const SCROLLBACK = 200_000;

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
  /** Only for terminals. */
  resize(run: string, cols: number, rows: number): Promise<void>;
  /** Resolves when the process is over. */
  stop(run: string): Promise<void>;
  has(run: string): Promise<boolean>;
  /** All there are, terminals among them. */
  list(): Promise<string[]>;
  /** Ends the agents that nobody asks for any more, such as those of a core that has crashed. Terminals stay. */
  keep(runs: string[]): Promise<void>;
  /** Everything after `after`, also what was written before this call. */
  follow(run: string, after: number, on: (line: AgentLine) => void): Promise<() => void>;
  /** Up to here everything is in the journal and may be forgotten. */
  seen(run: string, seq: number): void;
}

interface Run {
  isTerminal: boolean;
  write(text: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: 'SIGKILL'): void;
  isOver: boolean;
  lines: AgentLine[];
  last: number;
  written: number;
  followers: Set<(line: AgentLine) => void>;
}

export class AgentProcesses implements Agents {
  private readonly runs = new Map<string, Run>();

  async start(id: string, { command, args, cwd, env, terminal }: AgentCommand): Promise<void> {
    if (this.runs.has(id)) return;
    const all = Object.fromEntries(Object.entries({ ...process.env, ...env }).filter(([, value]) => value !== null)) as NodeJS.ProcessEnv;
    const run: Run = { isTerminal: terminal !== undefined, write: () => {}, resize: () => {}, kill: () => {}, isOver: false, lines: [], last: 0, written: 0, followers: new Set() };
    this.runs.set(id, run);
    let kept = 0;
    const tell = (line: Omit<AgentLine, 'seq'>) => {
      const next = { seq: ++run.last, ...line };
      run.lines.push(next);
      if (run.isTerminal) for (kept += next.line?.length ?? 0; kept > SCROLLBACK && run.lines.length > 1; ) kept -= run.lines.shift()!.line?.length ?? 0;
      for (const follower of run.followers) follower(next);
    };
    const gone = (reason: string) => {
      if (run.isOver) return;
      run.isOver = true;
      tell({ gone: reason });
    };
    if (terminal) startTerminal(run, { command, args, cwd, env: all, terminal }, (line) => tell({ line }), gone);
    else startAgent(run, spawn(command, args, { cwd, env: all, stdio: ['pipe', 'pipe', 'pipe'] }), (line) => tell({ line }), gone);
  }

  async write(id: string, nth: number, line: string): Promise<void> {
    const run = this.runs.get(id);
    if (!run || nth <= run.written) return;
    run.written = nth;
    run.write(run.isTerminal ? line : `${line}\n`);
  }

  async resize(id: string, cols: number, rows: number): Promise<void> {
    this.runs.get(id)?.resize(cols, rows);
  }

  async stop(id: string): Promise<void> {
    const run = this.runs.get(id);
    this.runs.delete(id);
    if (!run || run.isOver) return;
    run.kill();
    const late = setTimeout(() => run.isOver || run.kill('SIGKILL'), 2_000);
    late.unref();
    for (const end = Date.now() + 3_000; !run.isOver && Date.now() < end; ) await new Promise((r) => setTimeout(r, 10));
    clearTimeout(late);
  }

  async keep(runs: string[]): Promise<void> {
    await Promise.all([...this.runs].map(([id, run]) => (run.isTerminal || runs.includes(id) ? null : this.stop(id))));
  }

  async list(): Promise<string[]> {
    return [...this.runs.keys()];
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
    if (run.isOver && run.lines.length === 0) this.runs.delete(id);
  }

  /** Resolves when they are gone: nobody could end them afterwards. */
  async stopAll(): Promise<void> {
    const all = [...this.runs.values()];
    for (const id of [...this.runs.keys()]) void this.stop(id);
    for (const end = Date.now() + 1_500; all.some((run) => !run.isOver) && Date.now() < end; ) await new Promise((r) => setTimeout(r, 20));
    for (const run of all) if (!run.isOver) run.kill('SIGKILL');
  }
}

function startAgent(run: Run, child: ChildProcessWithoutNullStreams, say: (line: string) => void, gone: (reason: string) => void): void {
  run.write = (text) => void child.stdin.write(text);
  run.kill = (signal) => void child.kill(signal);
  let rest = '';
  let errors = '';
  const end = (reason: string) => gone(`${reason}${errors.trim() ? `: ${errors.trim()}` : ''}`);
  child.stdin.on('error', () => {});
  child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop()!;
    for (const line of lines) if (line.trim()) say(line);
  });
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => (errors = (errors + chunk).slice(-2000)));
  child.on('error', (error) => end(error.message));
  child.on('close', (code, signal) => end(`The agent has ended (${code ?? signal})`));
}

/** Bun has terminals, Node has none: in a dev server the terminal of the user is beside it anyway. */
function startTerminal(run: Run, { command, args, cwd, env, terminal }: Omit<AgentCommand, 'env'> & { env: NodeJS.ProcessEnv }, say: (text: string) => void, gone: (reason: string) => void): void {
  if (typeof Bun === 'undefined') return gone('There are no terminals here');
  const decoder = new TextDecoder();
  try {
    const child = Bun.spawn([command, ...args], {
      cwd,
      env,
      terminal: {
        ...terminal,
        data: (_, chunk) => {
          const text = decoder.decode(chunk, { stream: true });
          if (text) say(text);
        },
      },
    });
    run.write = (text) => void child.terminal!.write(text);
    run.resize = (cols, rows) => void (run.isOver || child.terminal!.resize(cols, rows));
    // A shell does not mind being asked politely.
    run.kill = (signal) => void child.kill(signal ?? 'SIGHUP');
    void child.exited.then((code) => gone(`Ended (${code})`));
  } catch (error) {
    gone(error instanceof Error ? error.message : String(error));
  }
}
