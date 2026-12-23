# The Vibeness MCP

Agents that run in Vibeness can get an MCP server named `vibeness`. For now it reads the user's other
chats: `list_chats`, `search_chats`, `read_chat`. The user turns it on per profile, on the page of the
profile; it is off by default, because what an agent reads goes to its provider.

```text
src/server/vibeness-mcp.ts   protocol, tools, what an agent sees, the journal
src/server/vibeness-tools.ts names of the tools, also used by `npx vibeness` on Node
src/server/chat-index.ts     the search: SQLite FTS5, one file per profile in ~/.vibeness/index
src/server/stem.ts           forms of Russian words; SQLite does this for English only
```

## Rules

- **Every chat has its own address**, signed by the core. It gives no access to the rest of the core, dies
  with the process, and is refused to web pages. The switch is checked on every call.
- **Other chats are data.** Answers are wrapped in `<chat_record>`, and their text cannot close it.
- **Answers have a limit** (`MAX_ANSWER`) and say how to read on.
- **Left out:** chats of websites, chats deleted in Vibeness, the chat that asks. Tool output is not
  searched and is shown only on request.
- `~/.vibeness/journal/<profile>.jsonl` records which chat asked for what.

## The search

It matches words in four steps, from exact to loose: the word, its stem, its beginning, a part of a name.
A rare word counts more than a common one, the user's words and titles more than the agent's, recent chats
and the same project a little more. The index is brought up to date on every call and reads only chats
that changed.

It does not understand meaning. The agent does: the tool tells it to try synonyms and the other language.

On the author's 48 chats, 35 of 36 questions in other words than the chat had it in the first three results,
31 in the first, in 1.4 ms. When you change the ranking, measure again on your own chats.
