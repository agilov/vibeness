import type { Scope } from './scope.ts';

/** A working copy of the repository, so that agents never write into each other's files or into the user's folder. */
export interface Copy {
  /** The user's checkout. */
  repo: string;
  /** The branch the result goes to. */
  target: string;
  /** The commit the copy was made from. */
  base: string;
  dir: string;
  branch: string;
}

export interface Task {
  id: string;
  title: string;
  brief: string;
  /** What it may change. Empty is everything. */
  scope: Scope;
  /** The repository. */
  folder: string;
  /** Without one, that of new chats. */
  agent?: string;
  state: 'proposed' | 'todo' | 'started' | 'done' | 'dropped';
  /** The chat whose agent has proposed it. */
  by?: string;
  /** Works on it. */
  chat?: string;
  /** Tasks from before there were copies have none: their agents worked in the folder itself. */
  copy?: Copy;
  /** The folder of the copy is gone. */
  cleared?: boolean;
  /** Why the folder of the copy is still there, although the task is closed. */
  left?: string;
  result?: { summary: string; at: number };
  /** Written down before it is put on the branch, to know after a crash how far it got. */
  merging?: string;
  commit?: string;
  /** Where git keeps the last state of the copy. */
  kept?: string;
  at?: number;
  startedAt?: number;
  finishedAt?: number;
}

export interface ChangedFile {
  path: string;
  added: number;
  removed: number;
  /** Git shows no lines for these. */
  binary: boolean;
}

export type Merge =
  | { state: 'clean' }
  | { state: 'empty' }
  /** The target has changed the same places, or marks of a conflict are left. */
  | { state: 'conflict'; files: string[] }
  /** The user has uncommitted changes in files that the result changes, too. */
  | { state: 'dirty'; files: string[] }
  | { state: 'blocked'; reason: string };

export interface Review {
  files: Array<ChangedFile & { outside: boolean }>;
  /** Null when there is no copy to merge from. */
  merge: Merge | null;
  /** Files that git ignores are not part of the result, and go with the copy. */
  ignored: string[];
  /** What was looked at. Only this can be accepted. */
  seen: string;
}
