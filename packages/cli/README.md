# vibeness

Connects a website to Claude Code on your computer.

```bash
npx vibeness https://example.com/connect/CODE
```

The website shows the command to run. It gets one chat with Claude, and Claude gets the website's own
MCP server: no files, no commands, no internet. The access ends with Ctrl+C.

You need Node.js 22 or newer and [Claude Code](https://claude.com/claude-code), signed in. The chat uses
your Claude plan and stays in your Claude Code history.

## For websites

Create a one-time address and answer two requests at it:

| Request | Answer |
| --- | --- |
| `GET` | `{ "relay": "wss://…", "mcp": { "url": "https://…", "headers": { "Authorization": "…" } } }` |
| `POST` with `{ "link": "vb1:…" }` | Any `2xx`. Hand the link to the page that shows the command. |

- Use a random code that is hard to guess, expires in a few minutes and is gone after the `POST`.
- The MCP server (streamable HTTP) must be on the same origin as the address.
- Its tools run without asking the user, so give the token in `headers` access to nothing but the
  project the user has open.
- Answer `404` or `410` for unknown and used codes.
- The link works once, for one browser on your origin. The page connects through the relay with the
  messages described in `packages/protocol`; everything is encrypted end to end.
