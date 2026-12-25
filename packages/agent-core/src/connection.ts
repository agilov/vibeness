import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { rpcError } from '@vibeness/protocol/acp';

export type Row = Record<string, unknown>;

export interface AgentCommand {
  /** For error messages, such as `claude`. */
  name: string;
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}

export interface AgentExit {
  /** The agent failed, and was not stopped by a signal. */
  failed: boolean;
  reason: string;
}

export interface AgentHandlers {
  /** `session/update`. A subagent's come with the id of its own session. */
  onUpdate(update: Row, sessionId: string | null): void;
  /** `session/request_permission`; answer it with `respond`. */
  onPermission(rpcId: string | number, params: Row): void;
  /** The process ended by itself, or did not start. Not called after `close`. */
  onExit(exit: AgentExit): void;
}

interface JsonRpcMessage {
  id?: string | number;
  method?: string;
  params?: Row;
  result?: Row;
  error?: { code?: number; message?: string; data?: unknown };
}

interface PendingCall {
  resolve: (value: Row) => void;
  reject: (err: Error) => void;
}

const STDERR_TAIL = 4000;
/** The last lines of stderr, usually the reason, may arrive after the exit event. */
const STDERR_WAIT_MS = 250;

/** One process of an agent that speaks ACP: JSON-RPC, a message per line. */
export class AgentConnection {
  private readonly agent: AgentCommand;
  private readonly handlers: AgentHandlers;
  private readonly killAfterMs: number;
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<number, PendingCall>();
  private nextId = 1;
  private stdout = '';
  private stderr = '';
  private ended = false;
  private closed = false;

  constructor(agent: AgentCommand, handlers: AgentHandlers, killAfterMs = 2500) {
    this.agent = agent;
    this.handlers = handlers;
    this.killAfterMs = killAfterMs;
    const child = spawn(agent.command, agent.args, {
      cwd: agent.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: agent.env,
    });
    this.child = child;

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => this.read(chunk));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-STDERR_TAIL);
    });
    // A process that has just died breaks the pipe. Its exit says why.
    child.stdin.on('error', () => {});

    child.on('error', (err) => {
      if (child.pid === undefined) this.end({ failed: true, reason: `Failed to start ${agent.command}: ${err.message}` });
    });
    child.on('exit', (code, signal) => {
      if (this.ended) return;
      this.ended = true;
      let told = false;
      const tell = () => {
        if (told) return;
        told = true;
        const tail = this.stderr.trim();
        this.end({
          failed: code !== 0 && code !== null,
          reason: `${agent.name} exited (${code ?? signal})${tail ? `: ${tail}` : ''}`,
        });
      };
      if (child.stderr.readableEnded) tell();
      else {
        child.stderr.once('end', tell);
        setTimeout(tell, STDERR_WAIT_MS).unref();
      }
    });
  }

  get alive(): boolean {
    return !this.ended && !this.closed;
  }

  request(method: string, params: Row): Promise<Row> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.write({ id, method, params });
      } catch (err) {
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  /** Nothing happens if the process is gone. */
  notify(method: string, params: Row): void {
    if (this.alive) this.write({ method, params });
  }

  /** Answers a request of the agent. Nothing happens if the process is gone. */
  respond(id: string | number, result: Row): void {
    if (this.alive) this.write({ id, result });
  }

  /** Ends the process, by force if it does not listen. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.rejectAll(new Error('Session terminated'));
    if (this.ended) return;
    const { child } = this;
    child.stdin.end();
    child.kill('SIGTERM');
    // `child.killed` only says that a signal was sent.
    const timer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }, this.killAfterMs);
    timer.unref();
    child.once('exit', () => clearTimeout(timer));
  }

  private end(exit: AgentExit): void {
    this.ended = true;
    if (this.closed) return;
    this.rejectAll(new Error(exit.reason));
    this.handlers.onExit(exit);
  }

  private rejectAll(err: Error): void {
    const calls = [...this.pending.values()];
    this.pending.clear();
    for (const call of calls) call.reject(err);
  }

  private write(message: Row): void {
    if (!this.alive) throw new Error(`${this.agent.name} is not running`);
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  }

  private read(chunk: string): void {
    this.stdout += chunk;
    let end = this.stdout.indexOf('\n');
    while (end !== -1 && !this.closed) {
      const line = this.stdout.slice(0, end).trim();
      this.stdout = this.stdout.slice(end + 1);
      if (line) this.handleLine(line);
      end = this.stdout.indexOf('\n');
    }
  }

  private handleLine(line: string): void {
    let msg: JsonRpcMessage;
    try {
      msg = JSON.parse(line) as JsonRpcMessage;
    } catch {
      return; // Some agents print logs here.
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.id !== undefined && !msg.method) {
      const call = this.pending.get(Number(msg.id));
      if (!call) return;
      this.pending.delete(Number(msg.id));
      if (msg.error) call.reject(new Error(rpcError(msg.error)));
      else call.resolve(msg.result ?? {});
      return;
    }
    if (msg.method === 'session/request_permission' && msg.id !== undefined) {
      this.handlers.onPermission(msg.id, msg.params ?? {});
      return;
    }
    if (msg.method === 'session/update') {
      const update = msg.params?.update;
      if (update && typeof update === 'object') {
        const sessionId = msg.params?.sessionId;
        this.handlers.onUpdate(update as Row, typeof sessionId === 'string' ? sessionId : null);
      }
    }
  }
}
