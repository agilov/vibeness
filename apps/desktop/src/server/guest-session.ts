/** What Claude Code may use in a chat held by a website, and how that is told to claude-agent-acp. */
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** The mode of chats held by websites: ask before every edit and command. */
export const GUEST_MODE = 'default';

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
export function guestClaudeOptions(
  limits: GuestLimits,
  env: Record<string, string | undefined>,
): Record<string, unknown> {
  const options = {
    // Without these the user's `permissions.allow` rules and all MCP servers would apply here too.
    settingSources: [],
    strictMcpConfig: true,
    permissionMode: GUEST_MODE,
  };
  if (limits.tools === 'project') return options;
  const isolated = { ...options, tools: [], disallowedTools: OWN_TOOLS };
  if (limits.tools === 'site') {
    return {
      ...isolated,
      mcpServers: limits.siteMcp ? { site: { type: 'http', ...limits.siteMcp } } : {},
      allowedTools: ['mcp__site'],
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
