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
import { feature, useLive } from '@vibeness/sdk/window';
import { Card, log } from '@features/panel';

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
  v.add(Card, { title: 'Page theme', about: 'Light or dark', render: Theme });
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
- Imports: \`react\`, \`lucide-react\`, \`@vibeness/ui\` (Button, Input, Textarea, Select, Switch, Checkbox, Slider, Badge, Alert), \`@vibeness/sdk\` in core.ts, \`@vibeness/sdk/window\` in ui.tsx, \`@features/panel\`, own files and own CSS. Nothing else of the project: call a script of it from core.ts instead.
- The card is about 340 pixels wide. No title inside of it, it has one. Colours, sizes and radii come from tokens: \`var(--text-secondary)\`, \`var(--border)\`, \`var(--bg-elevated)\`, \`var(--accent)\`, \`var(--radius-sm)\`, \`var(--font-size-sm)\` with \`var(--leading-sm)\`. Prefix your classes with the id.
- Small settings of the look: \`v.kept('name', initial)\`, read with \`useLive\`.
- \`place: 'chip' | 'above' | 'menu'\` in the card also puts it beside the button Tools, above the message or into the + menu. The user can change that.
- **Every script on the page can call the actions of a tool.** So no action runs a command, a query or a path that it is given.

Before you begin, \`deck_tools\` says what is there. When you are done, ask it again: it says what is wrong with a tool, and what it has done lately.`;

/** With the first message of a chat. The rest is asked for. */
export const INTRO = 'You are in Vibeness Web DevTools, a panel on the page that the user is developing. It has tools: small cards for this project, such as a switch of the theme, of the signed-in user or of test data. If the user wants such a tool made or changed, call deck_guide first. deck_tools says which there are, what is wrong with them and what they did.';
