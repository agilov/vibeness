import { randomUUID } from 'node:crypto';
import type { AgentLine, Agents } from '../program/agents.ts';

export interface NewTerminal {
  /** Its programs have the logins of this profile. */
  profile: string;
  folder: string;
  cols: number;
  rows: number;
}

/** Shells of the user. The program holds them like agents, so they stay while the core changes. */
export class Terminals {
  private last = 0;

  constructor(private readonly processes: Agents, private readonly loginsOf: (profile: string) => Record<string, string | null>) {}

  async open({ profile, folder, cols, rows }: NewTerminal): Promise<string> {
    const id = `terminal-${randomUUID()}`;
    const shell = process.env.SHELL || (process.platform === 'win32' ? 'powershell.exe' : process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
    await this.processes.start(id, {
      command: shell,
      args: process.platform === 'win32' ? [] : ['-l'],
      cwd: folder,
      env: { ...this.loginsOf(profile), CLAUDECODE: null, TERM: 'xterm-256color', COLORTERM: 'truecolor', TERM_PROGRAM: 'Vibeness' },
      terminal: { cols: within(cols, 20, 400), rows: within(rows, 5, 200) },
    });
    return id;
  }

  has = (id: string): Promise<boolean> => this.processes.has(own(id));
  close = (id: string): Promise<void> => this.processes.stop(own(id));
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
  follow(id: string, after: number, on: (line: AgentLine) => void): Promise<() => void> {
    return this.processes.follow(own(id), after, on);
  }
}

const within = (value: number, least: number, most: number) => Math.min(most, Math.max(least, Math.floor(Number(value) || 0)));

/** Agents are held in the same place, and are none of the terminals. */
function own(id: string): string {
  if (!id.startsWith('terminal-')) throw new Error('This is not a terminal');
  return id;
}
