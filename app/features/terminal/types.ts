export interface OpenShell {
  id: string;
  folder: string;
  /** What it was opened for. */
  command?: string;
  /** Why it is over. What it has said can still be read. */
  ended?: string;
}

export interface Place {
  folder: string;
  cols: number;
  rows: number;
}

export interface Line {
  seq: number;
  line?: string;
  gone?: string;
}

/** `seen` comes first: up to there, a window has shown it before. */
export type Said = Line | { seen: number };

export interface Ran {
  /** Without colours and what else is only for a screen. */
  output: string;
  ended: string;
  /** What the user has typed is known, and left out of it. Not after the core has changed in the meantime. */
  isClean: boolean;
}
