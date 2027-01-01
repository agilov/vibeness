# Delegation

An agent hands work to another agent of the user, here or on a host, and hears what came of it. The feature is `vibeness--delegate`.

## The same words as their own subagents

Claude Code, Codex and Antigravity can start subagents of their own: inside of their program, with models of their maker, on the same computer. Those stay as they are,
and Vibeness shows them. This is one level above, with other makers and other computers, so the tools do the same things in the same words:

| | Claude Code | Codex | Antigravity | Vibeness |
| --- | --- | --- | --- | --- |
| Who is there | list in its instructions | `list_agent_models` | list in its instructions | in the description of `start`; `agents` for all of it |
| Start | `Agent` with `prompt`, `description`, `subagent_type` | `spawn_agent` with `message` | `invoke_subagent` with `Prompt`, `Role` | `start` with `agent`, `prompt`, `description`, `role` |
| Say more | `SendMessage` | `send_input` | `send_message` | `start` again: the same agent remembers |
| Wait, or not | `run_in_background`, then a message | `wait` | a message | `wait`; `run_in_background`, then a message |
| Stop | `TaskStop` | `close_agent` | `manage_subagents` | `stop` |

(What Codex and Antigravity have is what they said of themselves on Dec 31, 2026.)

**Roles are shared.** Whoever is described in `.claude/agents/*.md` or `.codex/agents/*.toml`, in the project or for the user, can be the `role` of any agent: Codex can be the
reviewer that was written for Claude Code. Only the name, the description and the text are taken; the model and the tools in such a file are of its maker.

## What an agent is told

In the description of `start`, so in every chat, and short: who there is, what each is good at in one line, and on which computers with which system. `agents` tells the
rest at the moment it is asked: programs, folders, who is not signed in, what is left of the plan of each, roles, and how much may still be handed on. What is left is said by
the feature of that agent in its own words (`usage`), as every maker counts differently.

**Models** (feature `vibeness--models`). `agents` names those that each agent offers, the usual one first and without the older ones of a series, with what goes into a model, how much, and its price over
the API. `start` takes one of them as `model`. The facts are from the open catalogue [models.dev](https://models.dev): the whole list at once, when somebody wants to know for the first time and then
once a week at most, so nobody there learns which models are used here. Only the numbers and five words for what goes in are taken from it. A model that is not clearly the same one has no facts. They hold for
the model: its agent may pass on less. The user sees them in the menu with the models. `VIBENESS_MODELS` names another address of the same form.

**Computers.** Measured are system, processor, memory, graphics (`nvidia-smi`; on a Mac with Apple silicon, the chip) and what is free on the disk. What a computer is for, only the user knows: a line on the card of the
host, and for this computer in the settings of Delegation.

What an agent is good at is one line per agent in the settings of the feature: **what it does well. What it can take in and make. What it cannot do.** The user changes it there.
The first ones are of Dec 31, 2026:

| Agent | From where |
| --- | --- |
| Making pictures: Codex and Antigravity yes, Claude Code no | asked each program which tools it has; [the tools of Claude Code](https://code.claude.com/docs/en/tools-reference) |
| Audio and video: Antigravity takes both; Codex and Claude Code no audio | the same; [inputs of the models](https://www.benchleader.com/compare/claude-opus-5-6-vs-gemini-4-carbon) |
| Pictures: all three close together (MMMU-Pro 87.7 to 89.5) | [BenchLeader](https://www.benchleader.com/benchmarks/aa_mmmu_pro) |
| Code: Codex and Claude Code close together on Terminal-Bench 4.1, Antigravity somewhat behind | [Morph](https://www.morphllm.com/best-ai-coding-agents-2026), a second-hand list; the board itself could not be read |

So the lines about code are an opinion more than a measurement. No independent comparison of audio and video was found.

## Rules

- The one who gets the work always asks before it runs or changes something, and is told to change nothing unless `may_change` was said. It hands nothing on itself.
- At most three at once in a chat, and so many for one message of the user as the settings say. Stop and Archive end them.
- A host has its own files. The work has to say how to get what is needed, such as a branch to fetch.
- What a host says of itself is one line of plain text for each thing, as it stands beside our own words.
