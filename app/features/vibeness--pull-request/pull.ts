export type CheckState = 'passed' | 'failed' | 'running' | 'skipped';
export interface Check {
  name: string;
  state: CheckState;
  url: string | null;
}
export interface Pull {
  number: number;
  title: string;
  url: string;
  state: 'open' | 'draft' | 'merged' | 'closed';
  branch: string;
  checks: Check[];
  review: 'approved' | 'changes' | 'wanted' | null;
  hasConflicts: boolean;
  added: number;
  removed: number;
}

export const FIELDS = 'number,title,url,state,isDraft,headRefName,statusCheckRollup,reviewDecision,mergeable,additions,deletions';

const web = (url: unknown): string | null => (typeof url === 'string' && /^https?:\/\//.test(url) ? url : null);
/** There are two kinds: runs, such as those of Actions, and what others have reported for a commit. */
function checkOf(c: any): Check[] {
  const name = c?.name ?? c?.context;
  if (typeof name !== 'string') return [];
  const said = String(c.conclusion || c.state || c.status || '').toUpperCase();
  const state = c.status && c.status !== 'COMPLETED' ? 'running' : said === 'SUCCESS' ? 'passed' : /^(NEUTRAL|SKIPPED|STALE)$/.test(said) ? 'skipped' : /^(PENDING|EXPECTED|QUEUED|IN_PROGRESS|)$/.test(said) ? 'running' : 'failed';
  return [{ name: typeof c.workflowName === 'string' && c.workflowName ? `${c.workflowName} / ${name}` : name, state, url: web(c.detailsUrl ?? c.targetUrl) }];
}

/** From what `gh pr view --json` says. Null if it makes no sense. */
export function pullOf(text: string): Pull | null {
  let said: any;
  try {
    said = JSON.parse(text);
  } catch {
    return null;
  }
  const url = web(said?.url);
  if (typeof said?.number !== 'number' || !url) return null;
  const state = said.state === 'MERGED' ? 'merged' : said.state === 'CLOSED' ? 'closed' : said.isDraft === true ? 'draft' : 'open';
  // One that has run again counts as it is now.
  const checks = [...new Map((Array.isArray(said.statusCheckRollup) ? said.statusCheckRollup : []).flatMap(checkOf).map((c: Check) => [c.name, c] as const)).values()] as Check[];
  const review = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes', REVIEW_REQUIRED: 'wanted' }[String(said.reviewDecision)] ?? null;
  return { number: said.number, title: String(said.title ?? ''), url, state, branch: String(said.headRefName ?? ''), checks, review: review as Pull['review'], hasConflicts: said.mergeable === 'CONFLICTING', added: Number(said.additions) || 0, removed: Number(said.deletions) || 0 };
}

/** What all checks together say: one that has failed counts before those that still run. */
export function together(checks: Check[]): CheckState | null {
  for (const state of ['failed', 'running', 'passed'] as const) if (checks.some((c) => c.state === state)) return state;
  return null;
}
