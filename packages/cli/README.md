# vibeness

Connects a website to Claude Code, Codex or Antigravity on your computer.

```bash
npx vibeness https://example.com/connect/CODE
npx vibeness https://example.com/connect/CODE --agent codex        # or antigravity
```

The website shows the command to run. It gets one chat with the agent, and the agent gets the website's own
MCP server: no files, no commands, no internet. The access ends with Ctrl+C.

You need Node.js 22 or newer and the agent, installed and signed in. The chat uses your plan with the
agent and stays in its history. Codex also reads your global `~/.codex/AGENTS.md`, so do not keep
secrets there.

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

The page then opens the link with the client from this package (no dependencies, ES module):

```js
import { VibenessChat } from 'vibeness/client';

const options = { onChange: (state) => render(state) };
// After a page reload; `null` when there is no access yet.
let chat = VibenessChat.resume(options);
// Once the command has sent its link.
chat = VibenessChat.connect(link, options);

await chat.send('Set the tempo to 128');
await chat.stop();
```

`state` is `{ connection, status, messages, error }`; the types describe every value. Text of the agent
is Markdown and not trusted: do not insert it as HTML. The link works once, for one browser on your
origin; after that the browser keeps the access itself. With a Content Security Policy, allow the relay
in `connect-src`. Everything between the page and the computer is encrypted end to end.
