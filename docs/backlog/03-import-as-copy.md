# 3. Import by hand only, as a copy

**Rule:** the sidebar holds only chats started in Vibeness or imported by the user on the Import page.
Nothing else gets in, and nothing in it changes by itself because of another program.

## Import is a copy
An imported session may go on in its own harness. Sharing one session file means branches in its history and
an agent that misses half of the conversation. So:

1. Import shows the chat as it is now, marked "Copy from <harness>".
2. Until something is written here, "Update" appears when the original has gone on. Never by itself.
3. The first message forks the session: new id, same context. If the original has gone on, offer Update first.
4. After that both are independent. "Import again" makes another copy. No merging.
5. Deleting a copy never touches the original.

- A harness that cannot fork gets a new session with the text of the chat, and the chat says so.
- If the original is answering right now, wait until it is done. If it is active, warn that both agents work
  on the same files.
- Our own forks do not show up on the Import page.
- Chats imported earlier follow the same rules: they fork at the next message.

## To remove
- "Chat with open Claude Code sessions" completely: switch, sessions in the sidebar, polling, `/live-sessions`,
  sending into a live session, `live-claude.ts`, tests, docs.
- Its hook in the settings of Claude Code: remove exactly that one, once, in all profiles, and leave everything
  else in the file alone. Chats opened that way become imported ones.
- Bringing in changes when a chat is opened or the window gets the focus.

## "Could not read the chats of <host>"
Probably the host runs a version from before `/cli-sessions/find` and answers 404; not verified on the host.
Say the reason: old version, no connection, or timeout. Chats of the other machines stay usable.

**Tests:** both sides go on, Update before the first message, deleting a copy, a harness without fork, an old
host, and a session started in a terminal that must not appear after focus or restart.

## As built
- Forking is `session/fork` of ACP. Checked with the real adapters on a made-up session: Claude Code (0.119.2) and
  Codex (2.17.0) make a new file and leave the original as it was. Pi does not offer it and gets the text.
- A fork always takes all of the original. So the first message is refused, and kept in the field, while the
  original has news that are not shown here, or its agent is still answering.
- Chats of Web DevTools are not offered: it lists its own in `<vibeness home>/devtools-chats`. A search shows them as
  "In Web DevTools"; they come over by moving only.
- "Update and send" does both with one click.
- Import page: a click opens the copy that is there already; "Import again" makes another.
- Not verified: the reason for the error with a real old host. The page now names it.
