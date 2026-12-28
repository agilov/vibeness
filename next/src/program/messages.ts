import type { AgentCommand, AgentLine } from './agents.ts';

/**
 * The version of what follows. The program is updated rarely, so a new message or field must be one that the other
 * side can do without; anything else raises this. A release says in `release.json` which one its core needs.
 */
export const PROTOCOL = 1;

/** Between the program and its core. */
export type ToCore =
  | { type: 'go' }
  | { type: 'stop' }
  | { type: 'line'; run: string; line: AgentLine }
  | { type: 'result'; id: number; value?: unknown; error?: string };

export type ToProgram =
  /** Everything is loaded; nothing has been touched yet. */
  | { type: 'prepared' }
  /** It answers at this port, to which the program leads all connections. */
  | { type: 'live'; port: number }
  | { type: 'alive' }
  | { type: 'seen'; run: string; seq: number }
  | { type: 'use-release'; folder: string }
  | { type: 'call'; id: number; call: AgentCall };

export type AgentCall =
  | { do: 'start'; run: string; command: AgentCommand }
  | { do: 'write'; run: string; nth: number; line: string }
  | { do: 'resize'; run: string; cols: number; rows: number }
  | { do: 'stop'; run: string }
  | { do: 'has'; run: string }
  | { do: 'list' }
  | { do: 'keep'; runs: string[] }
  | { do: 'follow'; run: string; after: number };

export interface CoreConfig {
  /** What the program speaks: a newer core can do without what it does not know. */
  protocol: number;
  release: string;
  version: string;
  home: string;
  /** Of the program, for everybody outside. */
  port: number;
  token: string;
  safe: boolean;
  agent?: { command: string; args: string[] };
}
