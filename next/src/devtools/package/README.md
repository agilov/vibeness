<h1 align="center">Vibeness Web DevTools</h1>

<p align="center">A chat with your own coding agent, right on the page you are developing, and a deck of tools that it makes for you.</p>

- **Your agent, your login.** Claude Code, Codex or Antigravity, as they are installed on your computer.
- **It works on the page with you.** Point at an element, and the agent knows which file it comes from.
- **What an answer has changed** is shown below it, with one click to take it back.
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

Start the dev server and open the page as `localhost`.

## With any other server

```bash
npx @vibeness/devtools --proxy http://localhost:3000   # or: bunx @vibeness/devtools --proxy …
```

It opens the same site with the panel at `http://localhost:4173`. `--port` takes another port, `--cwd` another folder for the agent to work in.
The server has to be on this computer.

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
import { feature } from '@vibeness/sdk/window';
import { Card, log } from '@features/panel';

export default feature((v) => {
  const set = (theme: string) => {
    window.parent.document.documentElement.style.colorScheme = theme;
    log(v, 'set the theme', { theme });
  };
  v.add(Card, { title: 'Page theme', render: () => <><Button onClick={() => set('light')}>Light</Button> <Button onClick={() => set('dark')}>Dark</Button></> });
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

They are built by themselves. For an editor that knows their types, install `@types/react` and add `.vibeness/tsconfig.json`:

```json
{ "extends": "@vibeness/devtools/tsconfig.json" }
```

## Options

```ts
vibenessWebDevtools({
  home: '…',        // where chats are kept, instead of a folder for this project in ~/.vibeness-next/devtools
  trustPage: true,  // see below
});
```

## Security

- **Only on this computer.** The panel answers browsers on this computer that open the page as `localhost` or `127.0.0.1`. Not the network, even with `vite --host`, and no website that leads its own name to your computer or asks from elsewhere.
- **A key for every start.** Without it, nothing is answered.
- **Scripts of the page can do what the panel can**, also those from elsewhere. So the agent always asks before it changes a file or runs a command, whatever you have allowed it elsewhere, and the question is in a frame that those scripts cannot reach. `trustPage: true` turns that off: then every script on the page can do whatever your agent can.
- **They can also call the actions of your tools.** So do not write one that runs a command, a query or a path that it is given.
- **Chats stay out of the project.** They are in `~/.vibeness-next/devtools`, where nobody commits them and no server gives them away. Two dev servers of one project have chats of their own.
- Tools of a project run without a question, as its `vite.config.ts` does.

Please report a weakness [in private](https://github.com/agilov/vibeness/security/advisories/new).

## License

MIT © 2026 Roman Agilov. Not affiliated with Anthropic, OpenAI or Google.
