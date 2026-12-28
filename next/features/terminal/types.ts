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
