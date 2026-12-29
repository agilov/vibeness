import type { AgentTool } from '@vibeness/sdk/internal';
import type { Copy, Task } from './types.ts';

/* What agents are told. */

export const PROPOSE: Pick<AgentTool, 'description' | 'input'> = {
  description:
    'Proposes a task to the user, for another agent to do in its own copy of this repository, at the same time as other work. The user decides whether and when it starts. ' +
    'Use it when the user asks to split up work, to put something aside for later, or to give work to another agent. Do not start that agent yourself, from a shell or a skill, unless the user asks for that. ' +
    'For a step of your own work use your own plan. Propose few tasks, each with a result that can be checked and merged by itself, and with scopes that do not overlap: tasks that change the same files have to wait for each other.',
  input: {
    title: { type: 'string', description: 'What will be different afterwards, in a few words' },
    brief: {
      type: 'string',
      description: 'Everything the other agent has to know. It sees neither this chat nor your thoughts: say what to do and why, which files matter, what has been decided, and how to tell that it is done.',
    },
    scope: { type: 'string', description: 'Folders, files or patterns the task may change, relative to the repository and separated by commas, e.g. "src/cart, docs/cart.md"' },
    agent: { type: 'string', description: 'Which agent, if it matters, e.g. "Codex". Otherwise one like you' },
  },
};

export const REPORT: Pick<AgentTool, 'description' | 'input'> = {
  description: 'Reports the result of your task to the user, who then looks at your changes. Call it when the task is done, or when you cannot get any further. Call it again after more changes.',
  input: { summary: { type: 'string', description: 'Short and honest: what you changed, how you checked it and with what outcome, and what is left or uncertain' } },
};

/** Beside every message, so that it holds for an agent that begins anew, too. */
export function aboutTask({ id, title, scope, copy }: Task): string {
  return [
    `You work on the task ${id}, “${title}”, given to you in Vibeness.`,
    ...(copy
      ? [
          `- This folder is your own copy of the repository, made from ${copy.target}. Work only here. Others work in their own copies at the same time. Nothing is installed in the copy at first, such as node_modules.`,
          scope.length > 0
            ? `- Your scope is ${scope.map((s) => `\`${s}\``).join(', ')}. If the task needs a change anywhere else, stop and ask the user first: somebody else may be working there.`
            : '- The task has no limits on which files you may change, but change only what it needs.',
          '- You do not have to commit or merge. The user looks at your changes and takes them over. Files that git ignores are not taken over.',
        ]
      : []),
    '- At the end call the tool tasks_report: what you changed, how you checked it, and what is left or uncertain.',
  ].join('\n');
}

const files = (all: string[]) => all.map((f) => `- ${f}`).join('\n');

export function aboutConflicts({ target }: Copy, { onto, marked, other }: { onto: string; marked: string[]; other: string[] }): string {
  return [
    `The branch ${target} has changed the same places as you. I have brought its changes into your folder.`,
    ...(marked.length > 0 ? [`These files have conflict marks now:\n\n${files(marked)}\n\nEdit them so that both sides keep their purpose, and remove the marks. You need no git commands for that.`] : []),
    ...(other.length > 0 ? [`In these files there could be no marks, because one side has deleted them or they are not text:\n\n${files(other)}\n\nCompare them with \`git show ${onto}:<file>\` and decide what they should be.`] : []),
    'Check the result, then call tasks_report again.',
  ].join('\n\n');
}

export const commitMessage = ({ title, brief, result }: Task) => `${title}\n\n${result?.summary ?? brief}`.trim();
