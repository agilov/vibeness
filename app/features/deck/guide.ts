/** For the agent, when it is about to make or change a tool. */
export const GUIDE = `# Tools of this project in Web DevTools

A tool is a small folder of TypeScript. It appears as a card in the open panel as soon as its files are there, without a build and without loading the page again.

- \`.vibeness/local/features/<id>/\`: for this person alone, git does not see it. Use this unless the user wants to share the tool.
- \`.vibeness/features/<id>/\`: for everybody who works on the project, committed with it.

\`<id>\` is lower case with dashes, and is the name of the folder, too. Write \`feature.json\` last: without it there is no tool.

\`\`\`json
{ "id": "page-theme", "name": "Page theme", "description": "Light or dark, without loading the page again", "api": 1 }
\`\`\`

\`\`\`tsx
// ui.tsx: runs in the panel
import { Button } from '@vibeness/ui';
import { useState } from 'react';
import { Card, feature, log, useLive } from '@vibeness/sdk/window';

export default feature((v) => {
  function Theme() {
    const [mode, setMode] = useState('');
    const count = useLive(v.live<number>('count')) ?? 0; // a state of core.ts
    const set = (next: string) => {
      window.parent.document.documentElement.style.colorScheme = next; // the page itself
      setMode(next);
      log(v, 'set the theme', { next });
    };
    return <div style={{ display: 'flex', gap: 6 }}>{['light', 'dark'].map((m) => <Button key={m} size="sm" variant={m === mode ? 'primary' : 'outline'} onClick={() => set(m)}>{m}</Button>)}</div>;
  }
  v.add(Card, { title: 'Page theme', about: 'Light or dark', render: Theme }, { name: 'card' });
});
\`\`\`

\`\`\`ts
// core.ts: only if Node is needed (files, a database, variables). It runs in the dev server.
import { AgentTool, feature } from '@vibeness/sdk';

export default feature((v) => {
  const count = v.state<number>('count', 0); // kept on the disk
  v.action('reset', () => count.set(0)); // in ui.tsx: await v.call('reset', args)
  v.add(AgentTool, { description: 'How many there are', input: {}, run: () => count.get() }, { name: 'count' }); // you can use it, too
});
\`\`\`

- The page: \`window.parent\` and \`window.parent.document\`. What a tool has changed there, it takes back in \`v.onStop(() => …)\`.
- Imports: \`react\`, \`lucide-react\`, \`@vibeness/ui\` (Button, Input, Textarea, Select, Switch, Checkbox, Slider, Badge, Alert), \`@vibeness/sdk\` in core.ts, \`@vibeness/sdk/window\` in ui.tsx, own files and own CSS.
- Code of the project, in both halves: \`import { price } from "@project/src/price"\`, from the folder in which its dev server runs. Its aliases and its installed packages work, too. Use what is there instead of writing it again. The tool is made anew when that file changes. It is a copy of its own: a store or a context that the page has filled is empty here, so reach for that through \`window.parent\`. In ui.tsx, only what runs in a browser, and no single-file components (.vue, .svelte).
- The card is about 340 pixels wide. No title inside of it, it has one. Colours, sizes and radii come from tokens: \`var(--text-secondary)\`, \`var(--border)\`, \`var(--bg-elevated)\`, \`var(--accent)\`, \`var(--radius-sm)\`, \`var(--font-size-sm)\` with \`var(--leading-sm)\`. Prefix your classes with the id.
- Small settings of the look: \`v.kept('name', initial)\`, read with \`useLive\`.
- \`place: 'chip' | 'above' | 'menu'\` in the card also puts it beside the button Tools, above the message or into the + menu. The user can change that.
- An action that cannot do what it should throws an Error with words for the user. The panel shows them at the tool, so do not catch and draw it yourself.
- **Every script on the page can call the actions of a tool.** So no action runs a command, a query or a path that it is given.

Before you begin, \`deck_tools\` says what is there. When you are done, ask it again: it says what is wrong with a tool, and what it has done lately.`;

/** For tools of the version before. */
export const OLD = `# Tools of the old format

\`.vibeness/devtools/shared/<id>.tool.tsx\` becomes \`.vibeness/features/<id>/\`, and one in \`devtools/local/\` becomes \`.vibeness/local/features/<id>/\`. They do not run any more. Read the old file first, and keep what the tool does and how it looks.

- \`export default defineTool({ id, title, description, render })\` from \`virtual:vibeness-web-sdk\`: \`feature.json\` with id, name and description, and \`ui.tsx\` with \`v.add(Card, { title, about, render })\`. \`category\` is gone.
- \`render(ctx)\` was a function, and \`render\` is a component now: hooks belong into it, and \`ctx\` into \`v\`.
- \`slot: 'dock'\` is \`place: 'chip'\`, \`'above-composer'\` is \`'above'\`, \`'plus-menu'\` is \`'menu'\`; \`slotLabel\` is \`short\`, \`slotTone: 'warn'\` is \`warns: true\`, \`onMenuAction\` is \`run\`. \`compact\` and \`expandable\` are gone: a long card gets a button to show all of it.
- \`ctx.page.window\` and \`ctx.page.document\` are \`window.parent\` and \`window.parent.document\`; \`ctx.page.emit(name, detail)\` is \`window.parent.dispatchEvent(new CustomEvent(name, { detail }))\`; \`ctx.page.reload()\` is \`window.parent.location.reload()\`.
- \`ctx.storage.get/set\` is \`v.kept(name, initial)\`. \`ctx.log(what, detail)\` is \`log(v, what, detail)\`.
- \`<id>.server.ts\` with \`export async function save(payload, { root, env })\` is \`core.ts\` with \`v.action('save', (payload, client) => …)\`; the folder of the project is \`client.folder\` when \`client.kind === 'project'\`, and variables are in \`process.env\`. \`ctx.server.call('save', payload)\` is \`v.call('save', payload)\`.
- \`ctx.ui\`: Button (\`default\` is \`outline\`, \`danger\` is \`destructive\`), Input, Select (\`onChange\` is \`onValueChange\`) and Badge come from \`@vibeness/ui\`, Toggle is Switch, Notice is Alert. Row and Stack are a \`div\` with \`display: flex\` and \`gap\`.

Convert one after the other, look at \`deck_tools\` after each, and delete the old files only when the new tool works.`;

/** With the first message of a chat. The rest is asked for. */
export const INTRO = 'You are in Vibeness Web DevTools, a panel on the page that the user is developing. It has tools: small cards for this project, such as a switch of the theme, of the signed-in user or of test data. If the user wants such a tool made or changed, call deck_guide first. deck_tools says which there are, what is wrong with them and what they did.';
