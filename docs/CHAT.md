# What the chat still needs

Compared on Dec 29, 2026 with the desktop app of Claude Code and the Antigravity App 2.43, by their public documentation and changelogs, and on Dec 31 by a look at
the window of Antigravity:
[Claude](https://code.claude.com/docs/en/desktop), [Antigravity](https://antigravity.google/docs/changelog/). We take what a thing does for the user, and make it our own way: no
code, texts, icons or pictures of theirs.

**C**: Claude has it. **A**: Antigravity has it. **V**: wished by the user, from their own use.

## There already

Queue and *Send now*, taking a queued message back, `/` commands and `@` files, any file as an attachment, thoughts and tools folded into one line, the plan with
its progress, subagents that can be opened, permission cards above the field, changes of an answer with undo and redo, context meter with what fills it and `/compact`, search in all chats,
groups and pins, dictation, going on with another agent, moving a chat to Web DevTools, chats on hosts.

Since Dec 31, 2026:

- **Code** in the colours of its language, in answers, diffs and files. A block is copied with one click; one of Markdown is shown as a preview, with its source one click away.
- **Diagrams** (Mermaid), **formulas** and SVG pictures are drawn, with their source one click away. A block of HTML can be opened as a **small page** that works in the answer. Nothing of
  it loads or sends anything: diagrams are shown as pictures, and a page runs in a frame that knows nothing of the window and cannot leave.
- **Below each message**: copy, *Fork from here*, *Go back to here and change it*, and its time. If answers after it have changed files, these can go back with the chat,
  all of them or none, and *Undo* brings both. What changed in the meantime and no edit of the agent names stays, unless the user picks it, too.
- **Files** that an answer names open beside the chat (feature `vibeness--files`): text, Markdown, HTML, PDF, pictures,
  folders. A name in the middle of a sentence is a link, too, once it is known that there is such a file. Text can be changed there and saved with `⌘S`; if the agent has written the
  file in the meantime, the user is asked first. The menu has add to the message, open in the
  editor, show in Finder, copy the path. Without a file open, the panel is the overview of the chat: what runs, what it has changed, and the links in its answers.
- **A plan** that waits for the user is a document: each point of it can be commented on, all comments go to the agent at once, and the next plan shows what is new in it.
- **Running commands** (feature `vibeness--running`): servers and other commands of an agent, also those that it has left behind, with what they say, where they listen, and a
  button that stops them. A line above the message field reminds of them.
- **A browser** (feature `vibeness--browser`) shows the dev server beside the chat, as wide as the panel or as a phone. Only pages of this computer; to point at something in them
  there are Web DevTools.
- **The pull request** of a chat (feature `vibeness--pull-request`), beside its title and in the overview: checks, reviews, conflicts, and a button that asks the agent to fix what
  failed. It is the one that the agent has opened, or that of the branch. GitHub's own program `gh` is asked; without it, nothing is shown.
- **`@` for other chats**, beside files: found by their name and by what was said. The agent gets their beginning and their end as a quote. Only chats of this computer.
- **More than one folder** in a chat: added in the menu of its folder, before it begins or later. `@` finds files in all of them. *Changes* of an answer, with their Undo, are of the
  folder of the chat only.
- **The next message** as the agent thinks it: it stands in the empty field, `Tab` takes it over, `Esc` puts it aside. Claude Code does that, for one small request after each answer, and a
  setting of its feature turns it off. The adapter of Codex tells it to one client only, and Antigravity does not have it.
- **A schedule** (feature `vibeness--schedule`, `/schedule`, a page of the settings, the menu of a chat): an agent begins at a set time, once, on days of the week or every so many minutes, in
  a new chat or in one that is there. Vibeness has to run for it. What was missed by less than six hours is done afterwards. On a host it runs there, whether this computer is on or not.
- **Talking** (feature *Voice*): it listens, sends after a pause, says the answer aloud while it is written, and listens again. `Esc` takes the word from it. Code, tables and addresses are
  not read; the agent is told that it is heard and not read. The browser or the system does the listening and the speaking, so how good the voices are depends on it. The language is a setting,
  for dictation as well.
- **A voice message**: where nothing writes down what is said, as in Firefox or with dictation turned off, the microphone records instead, and the agent gets the sound as a file with a word
  about what it is. Whether it can hear it depends on the agent and on the programs of the computer.
- **Quote**: text selected in an answer, a diff, a file or the terminal becomes a chip in the message.
- **Run** at a block of shell commands, or `!` and a command in the message field. They run in the terminal, in the folder of the chat or on its host. The block says how it
  ended, and the agent goes on from the command, its exit code and its output (the last 20,000 characters). By a setting of the feature *Chat*, that waits in the message
  instead. It also waits there after `Ctrl+C`, and in a chat that has not begun. What the user types into a command is taken out of it: the terminal knows which
  keys were pressed. Where it does not, because the core has changed meanwhile, nothing is sent by itself. Web DevTools have no terminal, so there is no *Run*.
- A chip in a message that was sent shows what is in it with a click.
- **Side question** (`/btw`, `⌘;`, feature `vibeness--aside`): asked while the agent works, in a copy of its conversation. It can be kept as a chat.
- **Comments on lines** of what an answer has changed. They gather in the message and go together.
- **Find** in the chat (`⌘F`), the list of the user's messages at its left edge, *Copy the whole chat*, and how much of the work is shown (`⌃O`): in one line, with thoughts, everything.
- `Esc` stops the answer; `⌘.` lists the shortcuts; **notifications** of the system, with a sound to choose (feature `vibeness--notify`). In the
  application they come from it, and a click leads to the chat (`app/shell/src/notifications.rs`). Where it may not show any, `osascript` does, without a click.
- **Delegation** (feature `vibeness--delegate`): an agent hands work to one of another maker, also on a host, and what they say is in a panel beside the chat.
- **Two chats side by side**: *Open beside* in the menu of a chat, a click with `⌘` in the sidebar, or `⌘\` for a new one. Each has its messages and its field; panels, shortcuts
  and `Esc` go by the one with the focus. Without room for two, only that one is shown. *Open in its own window* gives a chat a window without the sidebar.
- **Archive** in the menu of a chat. Writing in it brings it back.

## What is left

Nothing of what was compared.

What an agent has to offer differs, so whatever depends on it begins with a look at what comes through ACP
from Claude Code, Codex and Antigravity. Where one cannot do it, the button is not there. All three can copy a conversation (`session/fork`): `bun test/real-fork.ts <agent>` in
`app` tries it.
