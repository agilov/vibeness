/** What an agent may use in a chat held by a website, and how each agent is told so. */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findBinaryInPath } from '@vibeness/agent-core';

export type GuestAgentId = 'claude' | 'codex' | 'agy';

/** The mode of chats held by websites: ask before every edit and command. */
export const guestMode = (agent: string): string => (agent === 'codex' ? 'read-only' : 'default');

/** Name of the website's own MCP server; unlikely to be taken by one of the user's. */
const SITE_SERVER = 'vibeness-site';

/**
 * - `project`: Claude's own tools, in the project folder.
 * - `mcp`: no tools of its own, so no files, commands or internet. Only the chosen MCP servers.
 * - `site`: the same, with the MCP server of the website itself as the only one. Its tools act on
 *   the website, not on this computer, so they run without approval. Everything else is refused.
 */
export type GuestTools = 'project' | 'mcp' | 'site';

export interface SiteMcp {
  url: string;
  headers?: Record<string, string>;
}

export interface GuestLimits {
  /** Agents other than Claude Code support `site` only. */
  agent?: GuestAgentId;
  tools: GuestTools;
  /** Names of MCP servers from the user's Claude Code settings; used with `mcp` only. */
  mcpServers: string[];
  /** Used with `site` only. */
  siteMcp?: SiteMcp;
  /** Project whose MCP servers may be chosen besides the user's global ones. */
  workspace: string;
}

type McpServerConfig = Record<string, unknown>;

function readJson(file: string): Record<string, unknown> {
  try {
    return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** MCP servers Claude Code would load in this project: global, shared with the project, and local. */
export function readClaudeMcpServers(
  workspace: string,
  env: Record<string, string | undefined>,
): Record<string, McpServerConfig> {
  const home = env.CLAUDE_CONFIG_DIR || env.HOME || os.homedir();
  const settings = readJson(path.join(home, '.claude.json'));
  const projects = (settings.projects ?? {}) as Record<string, { mcpServers?: object }>;
  return {
    ...(settings.mcpServers as object),
    ...(readJson(path.join(workspace, '.mcp.json')).mcpServers as object),
    ...projects[workspace]?.mcpServers,
  };
}

/** The part of a server's config that is safe to show: no arguments, headers or environment. */
export function describeMcpServer(config: McpServerConfig): string {
  if (typeof config.url === 'string') {
    try {
      return new URL(config.url).host;
    } catch {
      return 'remote';
    }
  }
  return typeof config.command === 'string' ? path.basename(config.command) : 'local';
}

/**
 * Tools of Claude Code that touch files, commands or the network. `tools: []` already removes them
 * all; naming them keeps the promise if an adapter ever ignores that option.
 */
const OWN_TOOLS = [
  'Agent', 'Bash', 'Edit', 'Glob', 'Grep', 'KillShell', 'MultiEdit', 'NotebookEdit', 'PowerShell',
  'Read', 'Skill', 'Task', 'WebFetch', 'WebSearch', 'Write',
];

/** Options of the Claude Agent SDK, passed on by claude-agent-acp. */
function guestClaudeOptions(
  limits: GuestLimits,
  env: Record<string, string | undefined>,
): Record<string, unknown> {
  const options = {
    // Without these the user's `permissions.allow` rules and all MCP servers would apply here too.
    settingSources: [],
    strictMcpConfig: true,
    permissionMode: guestMode('claude'),
  };
  if (limits.tools === 'project') return options;
  const isolated = { ...options, tools: [], disallowedTools: OWN_TOOLS };
  if (limits.tools === 'site') {
    return {
      ...isolated,
      mcpServers: limits.siteMcp ? { [SITE_SERVER]: { type: 'http', ...limits.siteMcp } } : {},
      allowedTools: [`mcp__${SITE_SERVER}`],
    };
  }
  const servers = readClaudeMcpServers(limits.workspace, env);
  return {
    ...isolated,
    mcpServers: Object.fromEntries(
      Object.entries(servers).filter(([name]) => limits.mcpServers.includes(name)),
    ),
  };
}

/** Everything in Codex that reaches files, commands, the network or the user's other accounts. */
const CODEX_FEATURES_OFF = [
  'apps', 'browser_use', 'browser_use_external', 'computer_use', 'goals', 'hooks', 'image_generation',
  'in_app_browser', 'multi_agent', 'plugins', 'remote_plugin', 'shell_snapshot', 'shell_tool',
  'skill_mcp_dependency_install', 'sleep_tool', 'tool_suggest', 'unified_exec', 'unified_exec_tty',
  'view_image',
];

function codexConfig(siteMcp: SiteMcp, env: Record<string, string | undefined>): object {
  // The user's own servers stay in the config Codex loads, so each is switched off by name. When they
  // cannot be listed this throws, and the chat does not start.
  const listed = JSON.parse(
    execFileSync(findBinaryInPath('codex') ?? 'codex', ['mcp', 'list', '--json'], {
      env: env as NodeJS.ProcessEnv,
      encoding: 'utf8',
      timeout: 15_000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }),
  ) as Array<{ name: string }>;
  return {
    web_search: 'disabled',
    // `apply_patch` cannot be removed; without write access it does nothing.
    sandbox_mode: 'read-only',
    approval_policy: 'never',
    project_doc_max_bytes: 0,
    skills: { include_instructions: false },
    features: Object.fromEntries(CODEX_FEATURES_OFF.map((name) => [name, false])),
    mcp_servers: {
      ...Object.fromEntries(listed.map(({ name }) => [name, { enabled: false }])),
      [SITE_SERVER]: {
        url: siteMcp.url,
        http_headers: siteMcp.headers ?? {},
        default_tools_approval_mode: 'approve',
      },
    },
  };
}

/** `tools: []` removes Antigravity's own tools; MCP servers of the session stay available. */
const AGY_AGENT = `---
name: vibeness-site
description: Works with the tools of one website only.
tools: []
inheritMcp: false
inheritCustomizations: false
---
You help the user of a website with the tools of that website.
`;

export interface GuestSetup {
  args: string[];
  env: Record<string, string>;
  /** For ACP `session/new` */
  mcpServers: object[];
  meta?: object;
}

/** How to start an agent for a website. Throws when the agent cannot be limited as asked. */
export function guestSetup(
  agent: string,
  limits: GuestLimits,
  cwd: string,
  env: Record<string, string | undefined>,
): GuestSetup {
  if (agent === 'claude') {
    const meta = { claudeCode: { options: guestClaudeOptions(limits, env) } };
    return { args: [], env: {}, mcpServers: [], meta };
  }
  if (limits.tools !== 'site' || !limits.siteMcp) {
    throw new Error('Only Claude Code can be limited this way');
  }
  if (agent === 'codex') {
    return {
      args: [],
      env: {
        CODEX_CONFIG: JSON.stringify(codexConfig(limits.siteMcp, env)),
        INITIAL_AGENT_MODE: guestMode('codex'),
      },
      mcpServers: [],
    };
  }
  if (agent === 'agy') {
    const file = path.join(cwd, '.agents/agents/vibeness-site.md');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, AGY_AGENT);
    const headers = Object.entries(limits.siteMcp.headers ?? {});
    return {
      args: ['--agent', 'vibeness-site', '--include-default-customizations=false', '--sandbox'],
      env: {},
      mcpServers: [
        {
          type: 'http',
          name: SITE_SERVER,
          url: limits.siteMcp.url,
          headers: headers.map(([name, value]) => ({ name, value })),
        },
      ],
    };
  }
  throw new Error('This agent cannot be limited to the tools of a website');
}

/**
 * Antigravity asks before every MCP call. `name` is set by Antigravity itself, not by the model, so a
 * call that passes here can only go to the website's server.
 */
export function isSiteToolCall(agent: string, toolCall: Record<string, unknown>): boolean {
  const input = (toolCall.rawInput ?? toolCall.args) as Record<string, unknown> | undefined;
  return agent === 'agy' && toolCall.name === 'call_mcp_tool' && input?.ServerName === SITE_SERVER;
}
