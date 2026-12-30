import { randomUUID } from 'node:crypto';
import { SCROLLBACK, type AgentLine, type Agents } from '../program/agents.ts';

interface Heard {
  lines: AgentLine[];
  /** Characters in them. */
  size: number;
  listeners: Set<(line: AgentLine) => void>;
  stop: (() => void) | null;
}

export interface NewTerminal {
  /** Its programs have the logins of this profile. */
  profile: string;
  /** And this one instead of the main one of its agent. */
  login?: string;
  folder: string;
  cols: number;
  rows: number;
}

/** Shells of the user. The program holds them like agents, so they stay while the core changes. */
export class Terminals {
  private last = 0;
  private readonly heard = new Map<string, Heard>();

  constructor(private readonly processes: Agents, private readonly loginsOf: (profile: string, login?: string) => Promise<Record<string, string | null>>) {}

  async open({ profile, login, folder, cols, rows }: NewTerminal): Promise<string> {
    const logins = await this.loginsOf(profile, login);
    const id = `terminal-${profile}-${randomUUID()}`;
    const shell = process.env.SHELL || (process.platform === 'win32' ? 'powershell.exe' : process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
    await this.processes.start(id, {
      command: shell,
      args: process.platform === 'win32' ? [] : ['-l'],
      cwd: folder,
      env: { ...logins, CLAUDECODE: null, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'Vibeness' },
      terminal: { cols: within(cols, 20, 400), rows: within(rows, 5, 200) },
    });
    return id;
  }

  has = (id: string): Promise<boolean> => this.processes.has(own(id));
  async close(id: string): Promise<void> {
    await this.processes.stop(own(id));
    this.heard.get(id)?.stop?.();
    this.heard.delete(id);
  }


  /** Of a profile that is removed: they have its logins. */
  async closeAll(profile: string): Promise<void> {
    // A program from before does not know them.
    const all = await this.processes.list().catch(() => []);
    for (const id of all) if (id.startsWith(`terminal-${profile}-`)) await this.close(id);
  }

  resize = (id: string, cols: number, rows: number): Promise<void> => this.processes.resize(own(id), within(cols, 20, 400), within(rows, 5, 200));

  /**
   * The program writes the same number once, and none that is lower than the last. The time goes on where the core before
   * has stopped. Whoever may have to send a text again gives it a number: the time in microseconds.
   */
  write(id: string, text: string, nth = Math.max(this.last + 1, Date.now() * 1000)): Promise<void> {
    this.last = Math.max(this.last, nth);
    return this.processes.write(own(id), nth, text);
  }

  /** What it says after `after`, as far as it is remembered. `gone` comes last. */
  async follow(id: string, after: number, on: (line: AgentLine) => void): Promise<() => void> {
    // The program tells one listener of each process, so this one is for all.
    own(id);
    let known = this.heard.get(id);
    if (!known) {
      known = { lines: [], size: 0, listeners: new Set(), stop: null };
      this.heard.set(id, known);
      const heard = known;
      heard.stop = await this.processes.follow(id, 0, (line) => {
        heard.lines.push(line);
        for (heard.size += line.line?.length ?? 0; heard.size > SCROLLBACK && heard.lines.length > 1; ) heard.size -= heard.lines.shift()!.line?.length ?? 0;
        for (const listener of [...heard.listeners]) listener(line);
      });
    }
    for (const line of known.lines) if (line.seq > after) on(line);
    known.listeners.add(on);
    return () => void known.listeners.delete(on);
  }
}

const within = (value: number, least: number, most: number) => Math.min(most, Math.max(least, Math.floor(Number(value) || 0)));

/** Agents are held in the same place, and are none of the terminals. */
function own(id: string): string {
  if (!id.startsWith('terminal-')) throw new Error('This is not a terminal');
  return id;
}
