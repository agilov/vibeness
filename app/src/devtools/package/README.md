<h1 align="center">Vibeness Web DevTools</h1>

<p align="center">A chat with your own coding agent, right on the page you are developing, and a deck of tools that it makes for you.</p>

- **Your agent, your login.** Claude Code, Codex or Antigravity, as they are installed on your computer.
- **It works on the page with you.** Point at an element instead of describing it. Served by Vite, the agent is told the file and the line, too (React, Svelte), or the file (Vue).
  It can look at the page, click and type in it, and you see its cursor.
- **What an answer has changed** is shown below it, with one click to take it back. Files that no edit of the agent names are listed and left alone, unless you tick them.
- **Tools of the project.** “Make a tool to switch the signed-in user”: a card with buttons appears in the panel, without loading the page again.
- **Any stack.** The panel is a frame of its own. With Vite as a plugin, and in front of every other local server as a proxy.

Nothing of it is in what `vite build` makes.

## With Vite

```bash
npm install -D @vibeness/devtools   # or: bun add -d @vibeness/devtools
```

```ts
// vite.config.ts
import { defineConfig } from 'vite';
import { vibenessWebDevtools } from '@vibeness/devtools';

export default defineConfig({
  plugins: [vibenessWebDevtools()],
});
```

Start the dev server and open the page as `localhost`. A small crystal is in the corner: click it, or press `⌘.`.

## With any other server

```bash
npx @vibeness/devtools --proxy http://localhost:3000   # or: bunx @vibeness/devtools --proxy …
```

It opens the same site with the panel at `http://localhost:4173`. `--port` takes another port, `--cwd` another folder for the agent to work in.
The server has to be on this computer. If the project brings tools of its own, it asks before it runs them; `--trust` says yes at once.

## In the panel

| | |
| --- | --- |
| `⌘.` or `Ctrl+.` | opens and folds the panel, from the page and from inside. `Esc` folds it, too |
| `⌘E` or `Ctrl+E` | picks an element of the page; with `⌘` or `Ctrl` held, several |
| `@` and `/` | a file of the project, and a command of the agent |
| `/vibe …` | makes or changes a tool of the project |
| `Enter`, `⌘Enter` | sends; while the agent works, puts it in the queue, or sends it at once |
| **+** | pictures of the page or of a part of it, files of any kind, a new tool, the way to the Vibeness app |

The button **Layout** in the header docks the panel to the left or right side, where it takes the room from the page and does not cover it. Floating, it is
dragged by its header. The title in the header opens the list of chats: rename, remove, move. The microphone is there where the browser has speech
recognition; some browsers send what is said to a service of theirs.

**A chat moves to the Vibeness app and back:** in the list of chats, choose **Move to Vibeness**, and paste the copied link into the empty message field of the app.
There, the menu of a chat has **Move to Web DevTools**. A chat is in one place at a time, on the same computer.

## Tools

Ask for one in the chat, or press **Tools → New tool**. A tool is a small folder of TypeScript:

- `.vibeness/local/features/<id>/` is yours alone. Git does not see it.
- `.vibeness/features/<id>/` is committed, for everybody who works on the project.

The menu of a tool moves it from one to the other, and puts it beside the chat. One that fails says why, with a button to have it repaired.

```json
{ "id": "page-theme", "name": "Page theme", "description": "Light or dark", "api": 1 }
```

```tsx
// .vibeness/features/page-theme/ui.tsx, beside the feature.json above
import { Button } from '@vibeness/ui';
import { Card, feature, log } from '@vibeness/sdk/window';

export default feature((v) => {
  const set = (theme: string) => {
    window.parent.document.documentElement.style.colorScheme = theme;
    log(v, 'set the theme', { theme });
  };
  v.add(Card, { title: 'Page theme', render: () => <><Button onClick={() => set('light')}>Light</Button> <Button onClick={() => set('dark')}>Dark</Button></> }, { name: 'card' });
});
```

A `core.ts` beside it runs in the dev server, for files, a database or a tool that the agent can call itself:

```ts
import { AgentTool, feature } from '@vibeness/sdk';

export default feature((v) => {
  v.action('reset', () => 'done'); // in ui.tsx: await v.call('reset')
  v.add(AgentTool, { description: 'Resets the test data', input: {}, run: () => 'done' }, { name: 'reset' });
});
```

An action that cannot do what it should throws an `Error` with words for people. The panel shows them at the tool, with a button to have it repaired.

Both halves can import code of your project as `@project/…` (`import { price } from '@project/src/price'`), with its aliases, and the packages that are installed there. A tool is made anew when that
code changes. It has a copy of its own: what the page keeps in memory is reached through `window.parent`. Single-file components (`.vue`, `.svelte`) cannot be imported.

They are built by themselves. For an editor that knows their types, install `@types/react` and add `.vibeness/tsconfig.json`:

```json
{ "extends": "@vibeness/devtools/tsconfig.json" }
```

## Options

```ts
vibenessWebDevtools({
  home: '…',        // where chats are kept, instead of a folder for this project in ~/.vibeness/devtools
  trustPage: true,  // see below
  // Asked after the agent has changed code, for what Vite does not know of: wait for your server, and say what is wrong, or null.
  afterChange: async () => ((await fetch('http://localhost:3000/health')).ok ? null : 'The API did not start'),
});
```

### Window buttons over the page

In a shell that draws its title bar over the page (Electron, Tauri, an installed web app), the header of the docked panel keeps clear of the buttons of the window.
Chromium says where they are. Another shell sets it on the root of the page, in pixels from that edge:

```css
:root {
  --window-controls-inset-left: 70px;
  --window-controls-inset-right: 0px;
}
```

### What your page fixes to the window

The docked panel takes its place from the page with a padding on `<html>`. What is `position: fixed` belongs to the window, and does not know of that: a
dialog in the middle would be too far to one side. While it is docked, `<html>` has the width of the panel:

```css
.dialog-backdrop {
  position: fixed;
  inset: 0 var(--vibeness-right, 0px) 0 var(--vibeness-left, 0px);
}
```

## New in 0.4

- Tools can import code of the project, and its packages (`@project/…`).
- An agent that is missing is there with the command that installs it.
- Going back to a message takes the files along that were changed since.
- Where the browser does not write down what is said, a voice message is recorded.
- Chats that were removed go from the disk after 30 days.

## Updating from 0.2

- **Tools** in `.vibeness/devtools/{local,shared}/*.tool.tsx` do not run any more. Nothing is deleted: **Tools** in the panel says how many there are, and **Convert**
  asks the agent to turn them into the new format.
- **Chats** are not taken over. The old ones are in `node_modules/.vite/vibeness-web-devtools-threads.json`, and each is also where its agent keeps its sessions, such as `claude --resume`.
- **The option `provider` is gone.** The panel asks at the first start, and the agent is chosen beside the message.
- **There is no mode any more.** The agent always asks before it changes something, whatever you have allowed it elsewhere. `trustPage: true` lets it work as in your terminal, and the mode can be chosen beside the model.
- `@vibeness/devtools/sdk` and `virtual:vibeness-web-sdk` are gone. See [Tools](#tools).

## Safety: what you should know

**Use it on pages whose scripts you trust.** Every script on the page, also an advert or a package from elsewhere, can do what the panel can. It can write to your
agent in your name, and read what the agent answers.

- **The agent asks before it changes a file or runs a command**, and the question is in a frame where those scripts cannot press the button.
  A long one has to be read to its end first. Safari and Firefox do not tell whether a page has covered the frame, so there the answer is given in a small window.
- **It does not ask before it reads.** Claude Code may read your project, Codex in its read-only mode possibly every file that you can read. What it has read it may say in
  the chat, and there a script can read it. So keep secrets out of reach where you do not trust the page.
- `trustPage: true` gives up the questions: then every script on the page can do whatever your agent can.
- **Scripts can also call the actions of your tools.** So do not write one that runs a command, a query or a path that it is given.
- **Tools of a project run without a question** in its dev server, as its `vite.config.ts` does. Behind the proxy, where the server may have nothing to do with these files,
  you are asked once for each project.
- **Only on this computer.** The panel answers browsers on this computer that open the page as `localhost` or `127.0.0.1`. Not the network, even with `vite --host`, not
  another website, also one on another port of this computer, and not a tunnel such as ngrok that says for whom it asks. **A tunnel that hides that cannot be told from
  you**, so do not open one to a server with DevTools.
- **Chats stay out of the project.** They are in `~/.vibeness/devtools`, where nobody commits them and no server gives them away, together with the files that answers have changed.
  Two dev servers of one project have chats of their own.

Please report a weakness [in private](https://github.com/agilov/vibeness/security/advisories/new).

## License

MIT © 2026 Roman Agilov. Not affiliated with Anthropic, OpenAI or Google.
