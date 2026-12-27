import type { AgentCommand, AgentLine } from './agents.ts';

/** Between the program and its core. Small on purpose: the program is updated rarely, so this must not change. */
export type ToCore =
  | { type: 'go' }
  | { type: 'stop' }
  | { type: 'line'; run: string; line: AgentLine }
  | { type: 'result'; id: number; value?: unknown; error?: string };

export type ToProgram =
  /** Everything is loaded; nothing has been touched yet. */
  | { type: 'prepared' }
  | { type: 'live' }
  | { type: 'alive' }
  | { type: 'seen'; run: string; seq: number }
  | { type: 'use-release'; folder: string }
  | { type: 'call'; id: number; call: AgentCall };

export type AgentCall =
  | { do: 'start'; run: string; command: AgentCommand }
  | { do: 'write'; run: string; nth: number; line: string }
  | { do: 'stop'; run: string }
  | { do: 'has'; run: string }
  | { do: 'follow'; run: string; after: number };

export interface CoreConfig {
  release: string;
  version: string;
  home: string;
  port: number;
  token: string;
  safe: boolean;
  agent: { command: string; args: string[] };
}
