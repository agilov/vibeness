import { execFile, type ChildProcess } from 'node:child_process';
import { statSync } from 'node:fs';
import os from 'node:os';

let open: ChildProcess | null = null;
/** The dialog of the core before, or of another window, is of no use any more. */
export const closeDialog = (): void => void open?.kill();

/** Asks with the dialog of the system, on the screen of this computer. Null when the user has closed it. */
export function pickFolder(at?: string): Promise<string | null> {
  const start = at && statSync(at, { throwIfNoEntry: false })?.isDirectory() ? at : os.homedir();
  // The path is an argument and not a part of the script, whatever is in it.
  const script = ['on run argv', 'tell me to activate', 'POSIX path of (choose folder with prompt "Choose a folder" default location (POSIX file (item 1 of argv)))', 'end run'];
  const [command, args] =
    process.platform === 'darwin' ? (['osascript', [...script.flatMap((line) => ['-e', line]), start]] as const)
    : process.platform === 'linux' ? (['zenity', ['--file-selection', '--directory', `--filename=${start}/`]] as const)
    : [null, []];
  if (!command) return Promise.reject(new Error('There is no dialog for folders on this system. Write the path'));
  closeDialog();
  return new Promise((resolve, reject) => {
    const child = execFile(command, [...args], (error, out, errors) => {
      if (open === child) open = null;
      const chosen = out.trim();
      if (!error && chosen) return resolve(chosen.length > 1 ? chosen.replace(/\/+$/, '') : chosen);
      // Closed: by the user (-128 on a Mac, 1 elsewhere), or because another one was opened.
      if (child.killed || /-128/.test(errors) || (command === 'zenity' && error?.code === 1)) return resolve(null);
      reject(new Error('The dialog for folders does not open. Write the path'));
    });
    open = child;
  });
}
