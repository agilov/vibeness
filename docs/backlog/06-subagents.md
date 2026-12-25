# 6. Subagents in the sidebar

**Wanted:** subagents that an agent has started show as a small tree below its chat, slightly indented and in
smaller type. The name says what each is doing. A click opens it to read, not to take part.

## In the sidebar
- One line each: state (running, waiting, done, failed) and what it works on: the `title` from the harness,
  else its task, shortened. Never "Agent" or an id.
- Numbered in the order they started. The number stays, also after others have finished.
- Running ones are always visible. Finished ones fold into one line, "3 finished".
- A subagent of a subagent gets one more indent, no deeper; below that the line names its parent.
- They belong to their chat: they move, fold and disappear with it, and cannot be dragged, pinned, renamed or
  put into a group.

## The view of a subagent
- The conversation as in a chat, live, with the task it was given at the top and a way back to the main chat.
- No model, mode or Stop. In place of the message field: "To step in, write to the main agent".
- A click there opens the main chat, puts the cursor into its field and **adds** to what is already typed:
  `Tell subagent 2 (Check the price rounding): `. Number *and* title: the main agent does not know our numbers.
- If it asks for permission, the request shows here and in the main chat, and one answer is enough.

## How
- `claude-agent-acp` and `codex-acp` both announce child sessions with `subagent_update` (id, title, role,
  state) to a client that states the capability `subagents` in `initialize`. Found in the code of the
  adapters, not tried yet. The part is unstable: without it everything must work as today.
- Messages of a child come with its own `sessionId`. They must not end up in the main chat, and the number
  of messages, usage and "running" of the main chat must not count them.
- With the capability on, the main chat may no longer get the usual tool call of a subagent. Check what
  shows in its place, and link it to the child.
- The adapters refuse messages to a child, so read-only is not only our rule.
- Finished subagents are kept with the chat, in a file of their own: a chat with many must not get slow.
- Belongs in `packages/agent-core`; Web DevTools must at least not break. Fake agent: a marker that starts two.
- Harnesses that report nothing show no tree.

**Not the same as tasks** ([TASKS.md](../TASKS.md)): a task has a chat of its own that the user talks to.

**Tests:** two at once, one that fails, one that asks for permission, a restart, a draft that is kept, an
adapter without the capability.

## As built
- `packages/agent-core/src/subagents.ts`, after docs/subagent-sessions.md of both adapters. The adapters no longer show
  the call that starts a subagent, and send what the two told each other instead. We make a call of it again, with the
  answer in it and "Open".
- What subagents said is kept in `<vibeness home>/threads/subagents/<chat>.json`: up to 200 messages each, tool output
  cut at 4,000 characters. The view asks for news every 0.7 s while one works, also over the relay.
- They end with their agent: after a restart those that worked are "Stopped".
- Not for chats of websites, and not in Web DevTools, which does not state the capability: there all is as before.
- A chat cannot be moved while one of its subagents works.
- **Not tried with a real Claude or Codex yet**, only with the fake agent, which follows the documents.
- Known gap, as before: when a subagent in the background ends after the answer, Claude may say something about it by
  itself. Such words outside a turn are dropped.
