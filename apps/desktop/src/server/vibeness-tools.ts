/**
 * Names of the Vibeness MCP server and its tools. Apart from the server itself, because `npx vibeness`
 * shares the agent session with the app but runs on Node, which has no `bun:sqlite`.
 */
export const VIBENESS_MCP = 'vibeness';
export const VIBENESS_TOOLS = ['list_chats', 'search_chats', 'read_chat', 'propose_task', 'report_result'] as const;

export const isVibenessTool = (name: unknown) => VIBENESS_TOOLS.some((t) => t === name);

/**
 * A call of the MCP server of Vibeness. Looks only at names that the harness sets itself, not at the
 * title, which the model may have a say in.
 */
export function isVibenessToolCall(harness: string, toolCall: Record<string, unknown>): boolean {
  if (harness === 'agy') {
    const input = (toolCall.rawInput ?? toolCall.args) as Record<string, unknown> | undefined;
    return toolCall.name === 'call_mcp_tool' && input?.ServerName === VIBENESS_MCP && isVibenessTool(input.ToolName);
  }
  if (harness === 'claude') {
    const meta = toolCall._meta as { claudeCode?: { toolName?: unknown } } | undefined;
    const name = meta?.claudeCode?.toolName;
    const prefix = `mcp__${VIBENESS_MCP}__`;
    return typeof name === 'string' && name.startsWith(prefix) && isVibenessTool(name.slice(prefix.length));
  }
  return false;
}
