import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { isInScope, overlaps, parseScope, type Scope } from './scope.ts';
import type { Task, TaskReview, TaskView } from './types.ts';
import { acceptWork, bringTargetIn, changedFiles, checkMerge, createWorktree, diffOf, findRepo, removeWorktree } from './worktrees.ts';

/** What tasks need from the chats of Vibeness. */
export interface TaskChats {
  /** Starts a chat in the folder with this first message and returns its id. `like`: a chat with the settings to use. */
  start(input: { folder: string; harness: string; title: string; message: string; like?: string }): string;
  send(threadId: string, message: string): boolean;
  /** The agent is no longer needed. */
  stop(threadId: string): void;
  /** `null` when the chat is gone. */
  state(threadId: string): { running: boolean; asks: boolean } | null;
}

export interface TaskDraft {
  title: string;
  brief: string;
  scope?: unknown;
  folder: string;
  harness?: string;
  proposedBy?: string;
}

/**
 * Tasks: work that the user gives to an agent, each with its own copy of the repository. Agents may
 * propose tasks and report results; starting and accepting is up to the user.
 */
export class Tasks {
  private readonly file: string;
  private tasks: Task[] = [];
  private lastId = 0;
  /** Steps on the same task run one at a time: two clicks must not merge twice. */
  private readonly busy = new Set<string>();

  constructor(
    private readonly home: string,
    profileId: string,
    private readonly chats: TaskChats,
    private readonly onChange: () => void = () => {},
  ) {
    this.file = path.join(home, 'tasks', `${profileId}.json`);
    try {
      if (existsSync(this.file)) ({ tasks: this.tasks, lastId: this.lastId } = JSON.parse(readFileSync(this.file, 'utf8')));
    } catch {
      // Never write over a file that we could not read: it may be all the user has.
      renameSync(this.file, `${this.file}.broken-${Date.now()}`);
    }
  }

  private save(): void {
    mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileSync(`${this.file}.tmp`, JSON.stringify({ lastId: this.lastId, tasks: this.tasks }, null, 2), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
    this.onChange();
  }

  get(id: string): Task {
    const task = this.tasks.find((t) => t.id === id);
    if (!task) throw new Error(`There is no task ${id}`);
    return task;
  }

  byThread(threadId: string): Task | undefined {
    return this.tasks.find((t) => t.threadId === threadId && t.state === 'started');
  }

  /** The project a folder belongs to: working copies count as the repository they were made from. */
  projectOf(folder: string): string {
    const task = this.tasks.find((t) => t.worktree && (folder === t.worktree.dir || folder.startsWith(t.worktree.dir + path.sep)));
    return task?.folder ?? folder;
  }

  private change(id: string, patch: Partial<Task>): Task {
    const next = { ...this.get(id), ...patch };
    this.tasks = this.tasks.map((t) => (t.id === id ? next : t));
    this.save();
    return next;
  }

  /** Newest first, with what the user needs to see at a glance. */
  list(): TaskView[] {
    const started = this.tasks.filter((t) => t.state === 'started');
    return this.tasks
      .map((task) => {
        const chat = task.state === 'started' && task.threadId ? this.chats.state(task.threadId) : null;
        return {
          ...task,
          working: chat?.running ?? false,
          asks: chat?.asks ?? false,
          waitsForUser: task.state === 'started' && (!chat?.running || chat.asks),
          overlapsWith:
            task.state === 'done' || task.state === 'dropped'
              ? []
              : started.filter((o) => o.id !== task.id && o.folder === task.folder && overlaps(o.scope, task.scope)).map((o) => o.id),
        };
      })
      .reverse();
  }

  async create(draft: TaskDraft): Promise<Task> {
    const title = draft.title?.trim().replace(/\s+/g, ' ').slice(0, 120);
    const brief = draft.brief?.trim();
    if (!title) throw new Error('The task needs a title');
    if (!brief) throw new Error('Say what is to be done');
    const scope = parseScope(draft.scope);
    const repo = await findRepo(this.projectOf(draft.folder));
    if (!repo) throw new Error('Tasks need a git repository with at least one commit, on a branch.');
    const task: Task = {
      id: `t${++this.lastId}`,
      title,
      brief,
      scope,
      folder: repo.root,
      harness: draft.harness || 'claude',
      state: draft.proposedBy ? 'proposed' : 'todo',
      proposedBy: draft.proposedBy,
      createdAt: Date.now(),
    };
    this.tasks.push(task);
    this.save();
    return task;
  }

  /** Before the start everything can be changed, afterwards nothing: the agent has read it. */
  update(id: string, patch: { title?: string; brief?: string; scope?: unknown; harness?: string }): Task {
    const task = this.get(id);
    if (task.state !== 'proposed' && task.state !== 'todo') throw new Error('The task has been started already');
    return this.change(id, {
      title: patch.title?.trim() || task.title,
      brief: patch.brief?.trim() || task.brief,
      scope: patch.scope === undefined ? task.scope : parseScope(patch.scope),
      harness: patch.harness || task.harness,
      // The user has read it, so it is no longer only a proposal.
      state: 'todo',
    });
  }

  private async alone<T>(id: string, work: (task: Task) => Promise<T>): Promise<T> {
    if (this.busy.has(id)) throw new Error('Wait until the previous step is done');
    this.busy.add(id);
    try {
      return await work(this.get(id));
    } finally {
      this.busy.delete(id);
    }
  }

  start(id: string): Promise<Task> {
    return this.alone(id, async (task) => {
      if (task.state !== 'proposed' && task.state !== 'todo') throw new Error('The task has been started already');
      const worktree = await createWorktree(this.home, task.folder, task.id, task.title);
      const threadId = this.chats.start({
        folder: worktree.dir,
        harness: task.harness,
        title: task.title,
        message: instructions(task, worktree.target),
        like: task.proposedBy,
      });
      return this.change(id, { state: 'started', worktree, threadId, startedAt: Date.now() });
    });
  }

  /** The agent says that it is done, or as far as it could get. */
  report(threadId: string, summary: string): Task {
    const task = this.byThread(threadId);
    if (!task) throw new Error('This chat does not belong to a task in progress');
    if (!summary.trim()) throw new Error('Say what you did');
    return this.change(task.id, { result: { summary: summary.trim().slice(0, 4_000), at: Date.now() } });
  }

  async review(id: string): Promise<TaskReview> {
    const task = this.get(id);
    if (!task.worktree || !existsSync(task.worktree.dir)) return { files: [], merge: { state: 'empty' } };
    const [files, check] = await Promise.all([changedFiles(task.worktree), checkMerge(task.worktree)]);
    return {
      files: files.map((f) => ({ ...f, outside: !isInScope(f.path, task.scope) })),
      merge: check.state === 'conflict' || check.state === 'dirty' ? check : { state: check.state },
    };
  }

  diff(id: string, file: string): Promise<string> {
    const { worktree } = this.get(id);
    if (!worktree) throw new Error('The task has not been started');
    return diffOf(worktree, file);
  }

  accept(id: string): Promise<Task> {
    return this.alone(id, async (task) => {
      const worktree = this.worktreeOf(task);
      const commit = await acceptWork(worktree, commitMessage(task));
      this.chats.stop(task.threadId!);
      return this.change(id, { state: 'done', commit, finishedAt: Date.now() });
    });
  }

  drop(id: string): Promise<Task> {
    return this.alone(id, async (task) => {
      if (task.state === 'done' || task.state === 'dropped') throw new Error('The task is closed already');
      if (task.state === 'started') {
        await removeWorktree(this.worktreeOf(task));
        this.chats.stop(task.threadId!);
      }
      return this.change(id, { state: 'dropped', finishedAt: Date.now() });
    });
  }

  /** Brings the news of the target branch in and lets the agent solve what does not fit together. */
  solveConflicts(id: string): Promise<Task> {
    return this.alone(id, async (task) => {
      const worktree = this.worktreeOf(task);
      const files = await bringTargetIn(worktree);
      if (files.length > 0) {
        this.chats.send(
          task.threadId!,
          `The branch ${worktree.target} has changed the same places as you. I have brought its changes into your folder; ` +
            `these files have conflict marks now:\n\n${files.map((f) => `- ${f}`).join('\n')}\n\n` +
            'Edit them so that both sides keep their purpose, and remove the marks. You need no git commands for that. ' +
            'Check the result, then call report_result again.',
        );
      }
      return this.change(id, {});
    });
  }

  private worktreeOf(task: Task) {
    if (task.state !== 'started' || !task.worktree) throw new Error('The task is not in progress');
    if (task.threadId && this.chats.state(task.threadId)?.running) throw new Error('The agent is still working. Stop it first.');
    return task.worktree;
  }
}

const commitMessage = (task: Task) => `${task.title}\n\n${task.result?.summary ?? task.brief}`.trim();

const scopeText = (scope: Scope) => scope.map((s) => `\`${s}\``).join(', ');

function instructions(task: Task, target: string): string {
  return [
    task.brief,
    '---',
    `This is task ${task.id}, “${task.title}”, given to you in Vibeness.`,
    `- This folder is your own copy of the repository, made from ${target}. Work only here. Others work in their own copies at the same time. Nothing is installed in the copy yet, such as node_modules.`,
    task.scope.length > 0
      ? `- Your scope is ${scopeText(task.scope)}. If the task needs a change anywhere else, stop and ask the user first: somebody else may be working there.`
      : '- The task has no limits on which files you may change, but change only what it needs.',
    '- You do not have to commit or merge. The user looks at your changes and takes them over.',
    '- At the end call the tool report_result of the MCP server vibeness: what you changed, how you checked it, and what is left or uncertain.',
  ].join('\n');
}
