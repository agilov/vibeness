import type { AgentCommand, AgentLine } from './agents.ts';

/**
 * The version of what follows. The program is updated rarely, so a new message or field must be one that the other
 * side can do without; anything else raises this. A release says in `release.json` which one its core needs.
 */
export const PROTOCOL = 1;

/**
 * The oldest Bun that a core of today runs with: it runs on the one that the program was made with. Terminals need this one.
 */
export const OLDEST_BUN = '1.3.5';

/** What the program knows of releases. */
export interface Releases {
  current: Known;
  /** The one to go back to. */
  previous: Known | null;
  /**
   * Versions that are not taken by themselves: the user has gone back from them, or, with a reason, they did not start.
   */
  passed: Record<string, string>;
  /** Where this program finds new ones, unless the user names another place. */
  server?: string;
}
export interface Known {
  version: string;
  /** What is new in it, in Markdown. */
  notes: string | null;
}

/** A release that somebody has, by its first line. */
export interface Offer extends Known {
  /** Than the one that runs. */
  newer: boolean;
  /** It is on this computer already. */
  installed: boolean;
  /** Why this program cannot run it: the application has to be replaced, which is to be had at `link`. */
  unfit: string | null;
  link: string | null;
  /** In bytes, unpacked. */
  size: number;
  /** It comes with another application than the one here, which can take its place. Not there: it is the same, or the user has to replace it. */
  application?: {
    /** Beside the release, `size` bytes of it. */
    file: string;
    size: number;
    /** This version does not run without it, so Vibeness has to start again. Otherwise it takes the place when the user quits. */
    needed: boolean;
    /** It is here and waits. */
    ready: boolean;
    /** Why it could not take the place the last time. */
    error?: string;
  };
}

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
  | { do: 'releases' }
  /** Whether the first line of a release may be believed, and what it says. */
  | { do: 'look'; head: string }
  /** From a file, into the home. It does not run yet. */
  | { do: 'install'; file: string }
  /** The application of the release with this first line, from an archive. It waits until the program ends. */
  | { do: 'install-application'; head: string; file: string }
  /** Everything ends, and the application that waits is opened. */
  | { do: 'restart' }
  /** Answers only if the core stays, with the reason. */
  | { do: 'use'; version: string }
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
  agent?: { command: string; args: string[]; careful?: { mode: string } };
  /** Without a window, for desktops from outside. */
  serve?: Serve;
}

export interface Serve {
  name: string;
  /** The address of this computer from outside, if it has one: whatever answers there leads to the port. */
  direct?: string;
  /** Where new chats start. */
  folder: string;
}
