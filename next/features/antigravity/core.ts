import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { AgentKind, askProgram, feature, findProgram } from '@vibeness/sdk';

/** `tools: []` takes its own tools away; the MCP servers of the session stay. */
const CONFINED = `---
name: vibeness-site
description: Works with the tools of one website only.
tools: []
inheritMcp: false
inheritCustomizations: false
---
You help the user of a website with the tools of that website.
`;

export default feature((v) =>
  v.add(AgentKind, {
    // It keeps its login in the keychain of the system, so it cannot have one per profile: no `env`.
    title: 'Antigravity',
    mark: { color: 'var(--harness-agy)', shape: 'M8 1.5C8.5 5.4 10.6 7.5 14.5 8C10.6 8.5 8.5 10.6 8 14.5C7.5 10.6 5.4 8.5 1.5 8C5.4 7.5 7.5 5.4 8 1.5Z' },
    signIn: 'agy login',
    account: async () => {
      const agy = findProgram('agy');
      if (!agy) return null;
      const { code, out, errors } = await askProgram(agy, ['login', '--status']);
      // A version that does not know the question fails, too.
      if (code === null || (code !== 0 && /unknown|unrecognized|not defined|usage/i.test(out + errors))) return null;
      return { signedIn: code === 0 };
    },
    careful: { mode: 'default' },
    confined: (mcp, { folder }) => {
      const file = path.join(folder, '.agents', 'agents', 'vibeness-site.md');
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, CONFINED);
      return { args: ['--agent', 'vibeness-site', '--include-default-customizations=false', '--sandbox'], mcpServers: [mcp] };
    },
    toolOf: ({ name, rawInput, args }) => {
      const input = rawInput ?? args;
      return name === 'call_mcp_tool' && input?.ServerName === 'vibeness' ? String(input.ToolName) : null;
    },
    command: () => {
      const agy = findProgram('agy');
      return agy ? { command: agy, args: ['acp'] } : { missing: 'Antigravity is not installed: https://antigravity.google' };
    },
  }, { name: 'agent', order: -10 }),
);
