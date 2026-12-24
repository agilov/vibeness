import { harnessProcessEnv } from './profiles.ts';
import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import os from 'node:os';

export interface TerminalSessionInfo {
  id: string;
  profileId: string;
  profileName: string;
  cwd: string;
  cols: number;
  rows: number;
  shell: string;
  alive: boolean;
  exitCode: number | null;
  createdAt: number;
}

interface BunTerminalHandle {
  write(data: string | Uint8Array): number;
  resize(cols: number, rows: number): void;
  close?: () => void;
}

interface ManagedTerminal {
  info: TerminalSessionInfo;
  proc: ReturnType<typeof Bun.spawn>;
  term: BunTerminalHandle;
  scrollback: string;
  clients: Set<ServerResponse>;
}

const MAX_SCROLLBACK_CHARS = 80_000;

export class TerminalManager {
  private readonly sessions = new Map<string, ManagedTerminal>();

  list(): TerminalSessionInfo[] {
    return Array.from(this.sessions.values()).map((s) => s.info);
  }

  /** Terminals in which a command is running right now. */
  running(): number {
    return [...this.sessions.values()].filter(
      (s) => s.info.alive && Bun.spawnSync(['pgrep', '-P', String(s.proc.pid)]).exitCode === 0,
    ).length;
  }

  get(id: string): TerminalSessionInfo | null {
    return this.sessions.get(id)?.info ?? null;
  }

  create(opts: {
    profileId: string;
    profileName: string;
    cwd: string;
    env: Record<string, string>;
    cols?: number;
    rows?: number;
  }): TerminalSessionInfo {
    const id = `term_${randomUUID().slice(0, 8)}`;
    const cols = Math.max(20, Math.min(400, opts.cols ?? 100));
    const rows = Math.max(5, Math.min(120, opts.rows ?? 24));
    const shell =
      process.env.SHELL ||
      (process.platform === 'darwin' ? '/bin/zsh' : process.platform === 'win32' ? 'powershell.exe' : '/bin/bash');

    const info: TerminalSessionInfo = {
      id,
      profileId: opts.profileId,
      profileName: opts.profileName,
      cwd: opts.cwd || os.homedir(),
      cols,
      rows,
      shell,
      alive: true,
      exitCode: null,
      createdAt: Date.now(),
    };

    const decoder = new TextDecoder();
    const clients = new Set<ServerResponse>();
    let managed!: ManagedTerminal;

    const broadcast = (payload: unknown) => {
      const frame = `data: ${JSON.stringify(payload)}\n\n`;
      for (const res of clients) {
        if (res.writableEnded) {
          clients.delete(res);
          continue;
        }
        try {
          res.write(frame);
        } catch {
          clients.delete(res);
        }
      }
    };

    const spawnOpts = {
      cwd: info.cwd,
      env: {
        ...harnessProcessEnv(opts.env),
        TERM: 'xterm-256color',
        COLORTERM: 'truecolor',
        TERM_PROGRAM: 'Vibeness',
      },
      terminal: {
        cols,
        rows,
        data: (_term: unknown, chunk: Uint8Array) => {
          const text = decoder.decode(chunk, { stream: true });
          if (!text) return;
          if (managed) {
            managed.scrollback += text;
            if (managed.scrollback.length > MAX_SCROLLBACK_CHARS) {
              managed.scrollback = managed.scrollback.slice(-MAX_SCROLLBACK_CHARS);
            }
          }
          broadcast({ type: 'data', data: text });
        },
      },
    };

    // Bun 1.3+ native PTY via `terminal` option (cast for @types/bun compatibility)
    const proc = Bun.spawn(
      opts.env.HOME ? [shell] : [shell, '-l'],
      spawnOpts as unknown as Parameters<typeof Bun.spawn>[1],
    );
    const term = (proc as unknown as { terminal: BunTerminalHandle }).terminal;

    managed = {
      info,
      proc,
      term,
      scrollback: '',
      clients,
    };

    this.sessions.set(id, managed);

    void proc.exited.then((code) => {
      info.alive = false;
      info.exitCode = typeof code === 'number' ? code : 0;
      broadcast({ type: 'exit', exitCode: info.exitCode });
    });

    return info;
  }

  attachStream(id: string, res: ServerResponse): boolean {
    const session = this.sessions.get(id);
    if (!session) return false;

    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    session.clients.add(res);

    // Send initial metadata + buffered scrollback
    res.write(
      `data: ${JSON.stringify({
        type: 'init',
        info: session.info,
        scrollback: session.scrollback,
      })}\n\n`,
    );

    if (!session.info.alive) {
      res.write(`data: ${JSON.stringify({ type: 'exit', exitCode: session.info.exitCode })}\n\n`);
    }

    res.on('close', () => {
      session.clients.delete(res);
    });

    return true;
  }

  write(id: string, data: string): boolean {
    const session = this.sessions.get(id);
    if (!session || !session.info.alive) return false;
    session.term.write(data);
    return true;
  }

  resize(id: string, cols: number, rows: number): boolean {
    const session = this.sessions.get(id);
    if (!session || !session.info.alive) return false;
    const c = Math.max(20, Math.min(400, Math.floor(cols)));
    const r = Math.max(5, Math.min(120, Math.floor(rows)));
    session.info.cols = c;
    session.info.rows = r;
    session.term.resize(c, r);
    return true;
  }

  kill(id: string): boolean {
    const session = this.sessions.get(id);
    if (!session) return false;
    try {
      session.proc.kill();
    } catch {
      // ignore
    }
    for (const res of session.clients) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    session.clients.clear();
    this.sessions.delete(id);
    return true;
  }

  killAll(): void {
    for (const id of Array.from(this.sessions.keys())) {
      this.kill(id);
    }
  }
}
