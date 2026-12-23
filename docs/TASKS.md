# Tasks

A task is an order to an agent with its own chat, its own copy of the repository, a scope and a result.
**Agents propose, the user starts and merges.** For a quick helper inside one chat, harnesses have their
own subagents; a task is for work with a result that somebody has to look at.

```text
src/server/tasks.ts       the tasks of a profile, their steps, what the agent is told
src/server/worktrees.ts   working copies, changes, merging: all git is here
src/server/scope.ts       scopes: what they contain and when two of them meet
src/ui/components/TasksPage.tsx
```

Tasks are kept in `~/.vibeness/tasks/<profile>.json`, the copies in `~/.vibeness/worktrees`.

## The way of a task

`proposed` (by an agent, with `propose_task`) or `todo` (by the user) → `started` → `done` or `dropped`.

A started task waits for the user whenever its agent does not work or asks for a permission. This is not
stored but read from the chat, so it is right after a crash, too. `report_result` adds a summary; a task
without one can be merged as well.

## Rules

- **The working copy is the wall, the scope an agreement.** Agents are asked to stay in their scope. If one
  does not, the review marks the file. Two scopes that meet give a warning before the start, not a ban.
- **A copy keeps files apart, nothing else.** An agent can still run any command its permission mode
  allows. A task has the mode of the chat that proposed it, or the default one.
- **Merging does everything or nothing.** The result is worked out without touching a file, then put on the
  branch as one commit in the user's name. It stops if the branch has changed the same places, if conflict
  marks are left, or if the user has uncommitted changes in the same files. Other uncommitted changes stay.
- **Conflicts are solved by the agent in its copy**, by editing files: a sandboxed agent may not write to the
  repository itself, so Vibeness does the git part.
- **Nothing is lost.** The last state of a merged or dropped task stays in git under `refs/vibeness/<id>-<title>`.
- After that the folder is gone and the chat can only be read.

## Not there yet

Installing dependencies in a new copy (the agent does it if it needs them), tasks on other hosts, epics and
checklists, agents that start agents, issues from GitHub or Linear.
