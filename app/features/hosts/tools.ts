/** What `/vibe` tells the agent about tools of the user: features for the window. `folder`: where those of the user are. */
export const tools = (folder: string): string => `# Tools in Vibeness

A tool is a feature of the user: a small folder of TypeScript in \`${folder}/<id>/\`, without a build and without installing anything. Create it there, and not in the project of this chat. \`<id>\` is lower case with dashes, and is the name of the folder, too. Write \`feature.json\` last: without it there is no tool.

\`\`\`json
{ "id": "my-counter", "name": "Counter", "description": "Counts what you want counted", "api": 1 }
\`\`\`

\`\`\`tsx
// ui.tsx: runs in the window
import { Button } from '@vibeness/ui';
import { Hash } from 'lucide-react';
import { feature, Panel, useLive } from '@vibeness/sdk/window';

export default feature((v) => {
  function View() {
    const count = useLive(v.live<number>('count')) ?? 0; // a state of core.ts
    return <Button variant="outline" onClick={() => void v.call('add', { by: 1 })}>{count}</Button>;
  }
  v.add(Panel, { title: 'Counter', icon: Hash, render: View }, { name: 'panel' });
});
\`\`\`

\`\`\`ts
// core.ts: only for what has to be kept, or needs files, programs or the network
import { AgentTool, feature } from '@vibeness/sdk';

export default feature((v) => {
  const count = v.state<number>('count', 0); // kept on the disk
  v.action('add', ({ by }: { by: number }) => count.set(count.get() + by));
  v.add(AgentTool, { description: 'How many there are', input: {}, run: () => String(count.get()) }, { name: 'count' }); // agents can use it, too
});
\`\`\`

- Places in the window, all from \`@vibeness/sdk/window\`: \`Panel\` { title, icon, render } beside the chat, which is the usual one for a tool; \`Page\` { title, icon, render } in the settings; \`TopAction\` { title, icon, run } a button in the top bar; \`Command\` { title, run } in the search; \`ComposerMenu\` { title, icon, run } behind the plus of the message field; \`AboveComposer\` a component above it.
- \`v.app\` is what the user looks at: \`chat\`, \`panel\`, \`page\`, \`draft\`, \`folder\`. Read with \`useLive\`, change with \`set\`. Small settings of the look: \`v.kept('name', initial)\`. What a tool has begun, it ends in \`v.onStop(() => …)\`.
- Imports: \`react\`, \`lucide-react\`, \`@vibeness/ui\` (Button, Input, Textarea, Select, Switch, Checkbox, Slider, Badge, Alert), the two of \`@vibeness/sdk\`, own files and own CSS (\`import './my-counter.css'\`). Nothing else.
- Colours, sizes and radii come from tokens: \`var(--text-secondary)\`, \`var(--border)\`, \`var(--bg-elevated)\`, \`var(--accent)\`, \`var(--radius-sm)\`, \`var(--font-size-sm)\` with \`var(--leading-sm)\`. Prefix your classes with the id. A panel is about 400 pixels wide and has a title already.

Vibeness sees the folder by itself. A new tool does not run until the user has turned it on, and so it is with every change of it. For that, Vibeness shows a card below your answer as soon as you have finished: with the name and the description from \`feature.json\`, and a button. So write a description that says what the user gets. End by offering to turn it on there, in one sentence, and do not send them into the settings. If it does not build, the card says why and lets them hand it back to you.`;
