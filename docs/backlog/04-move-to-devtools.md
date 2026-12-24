# 4. Move a chat to Web DevTools and back

**Now:** "Copy link" opens the same session in Web DevTools. The chat then lives in two places, and each side
catches up with the other before a message.

**Wanted:** a chat has one owner, so there is nothing to sync.
1. "Move to Web DevTools" in the menu of a chat copies a link. The chat stays until the link is used.
2. Pasted into Web DevTools, the chat opens there and disappears from Vibeness.
3. "Move to Vibeness" in Web DevTools does the same the other way.
4. The session stays the same, with all of its context.

**Rules**
- The two find out about a move through a small record in the Vibeness home. It also works when the other one
  is not running: it drops the chat at its next start.
- If the chat cannot be opened, it stays where it was.
- Not while the agent is answering.
- A link that was used says "already moved".
- Leaving the list neither deletes the session file nor marks the chat as deleted.
- The record carries the config folder of the harness, so chats of isolated profiles and own folders are found
  and go on with the same login. The link itself carries no paths.
- Chats of another host open only on that host; say so.
- Only for harnesses whose sessions Web DevTools can read (Claude Code, Codex).

**To remove:** `catchUp` on both sides, `agentKnowsUntil`, `syncThreadFromCli`, `/cli-sessions/sync`.

**Tests:** there and back, a link never pasted, the other side closed, a busy agent, pasting twice, an isolated
profile.

## As built
- `packages/agent-core/src/moves.ts`: offers and claims in `<vibeness home>/moves`. A claim remembers all earlier
  owners, so one that was closed for several moves still drops the chat.
- An imported chat without a message is copied first: the original itself never moves.
- "Keep it here" above the message field takes the offer back. Deleting the chat does, too.
- Into Vibeness a chat goes only with the profile whose config folder it uses; otherwise the message names it.
- A chat that works on a task cannot be moved.
- Both sides need this version. A chat that an earlier version had opened in both places stays in both until it
  is moved.
