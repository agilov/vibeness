import type { Task } from './types.ts';

/** The task of format 1, from before there were scopes and copies. */
interface First {
  id: string;
  title: string;
  brief: string;
  folder: string;
  state: 'proposed' | 'started' | 'done' | 'dropped';
  chat?: string;
  result?: string;
}

/** Who has proposed it was not kept, so nobody is said to have. When something happened is unknown, too. */
export const toCopies = (old: First[]): Task[] =>
  old.map(({ result, state, brief, ...task }) => ({
    ...task,
    brief: brief.trim() || task.title,
    scope: [],
    state: state === 'proposed' ? 'todo' : state,
    ...(result && { result: { summary: result, at: 0 } }),
  }));
