export interface Changed {
  path: string;
  /** Before it was moved. */
  from?: string;
  what: 'new' | 'changed' | 'added' | 'deleted' | 'moved' | 'conflict';
  staged: boolean;
}
export interface Status {
  folder: string;
  branch: string | null;
  ahead: number;
  behind: number;
  files: Changed[];
  /** Why there is nothing to show. */
  problem: string | null;
}
/** Which folder a window looks at. */
export interface Target {
  chat: string | null;
  folder: string;
}

export const nothing = (folder: string, problem: string): Status => ({ folder, branch: null, ahead: 0, behind: 0, files: [], problem });

/** Of `git status --porcelain=v2 --branch -z`. */
export function parse(folder: string, out: string): Status {
  const status: Status = { folder, branch: null, ahead: 0, behind: 0, files: [], problem: null };
  const words = { A: 'added', D: 'deleted', M: 'changed', T: 'changed', R: 'moved', C: 'added' } as Record<string, Changed['what']>;
  const lines = out.split('\0');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.startsWith('# branch.head ')) status.branch = line.slice(14) === '(detached)' ? 'no branch' : line.slice(14);
    else if (line.startsWith('# branch.ab ')) [status.ahead, status.behind] = line.slice(12).split(' ').map((n) => Math.abs(Number(n))) as [number, number];
    else if (line.startsWith('? ')) status.files.push({ path: line.slice(2), what: 'new', staged: false });
    else if (line.startsWith('u ')) status.files.push({ path: line.split(' ').slice(10).join(' '), what: 'conflict', staged: false });
    else if (line.startsWith('1 ') || line.startsWith('2 ')) {
      const parts = line.split(' ');
      const [index, tree] = [parts[1]![0]!, parts[1]![1]!];
      const isMoved = line.startsWith('2 ');
      status.files.push({ path: parts.slice(isMoved ? 9 : 8).join(' '), ...(isMoved && { from: lines[++i] }), what: words[index === '.' ? tree : index] ?? 'changed', staged: index !== '.' });
    }
  }
  return status;
}

export const inWords = ({ folder, branch, ahead, behind, files, problem }: Status): string =>
  problem ??
  [
    `Folder: ${folder}`,
    `Branch: ${branch}${ahead ? `, ${ahead} ahead` : ''}${behind ? `, ${behind} behind` : ''}`,
    files.length === 0 ? 'Nothing has changed.' : `${files.length} changed:`,
    ...files.map((f) => `- ${f.path} (${f.what}${f.staged ? ', staged' : ''})`),
  ].join('\n');
