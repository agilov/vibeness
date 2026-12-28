import { point } from '@vibeness/sdk/window';

/**
 * Lets other features run a command where the user sees it. This feature fills the point; while it is off, the point is
 * empty, and whoever wanted it shows the command instead.
 */
export const Shell = point.one<{
  /** Types the command into a new shell of the profile and runs it. Resolves when the shell has ended, which it does after the command. */
  run(command: string): Promise<void>;
}>('terminal.shell');
