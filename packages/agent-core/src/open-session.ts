import type { AgentConnection, Row } from './connection.ts';

export interface OpenSessionOptions {
  clientName: string;
  cwd: string;
  mcpServers: unknown[];
  meta: object | undefined;
  /** The session to go on with, if the agent still has it. */
  restoreId: string | null;
  /** Fail when that session cannot be restored, instead of starting another. */
  mustRestore?: boolean;
  /** The agent repeats the conversation while it loads a session. */
  onReplay(replaying: boolean): void;
}

export interface OpenedSession {
  sessionId: string;
  response: Row;
  restored: boolean;
}

/** The handshake, then `session/resume`, `session/load` or a new session, whichever works first. */
export async function openSession(agent: AgentConnection, opts: OpenSessionOptions): Promise<OpenedSession> {
  const init = await agent.request('initialize', {
    protocolVersion: 1,
    clientCapabilities: {
      fs: { readTextFile: false, writeTextFile: false },
      terminal: false,
    },
    clientInfo: { name: opts.clientName, version: '0.0.1' },
  });
  const caps = (init.agentCapabilities ?? {}) as Row;
  const sessionCaps = (caps.sessionCapabilities ?? {}) as Row;
  const params = { cwd: opts.cwd, mcpServers: opts.mcpServers, _meta: opts.meta };

  let failure = '';
  if (opts.restoreId) {
    // Resuming does not replay the conversation, so it comes first.
    const methods = [
      ...(sessionCaps.resume ? ['session/resume'] : []),
      ...(caps.loadSession || sessionCaps.load ? ['session/load'] : []),
    ];
    for (const method of methods) {
      try {
        opts.onReplay(method === 'session/load');
        const response = await agent.request(method, { sessionId: opts.restoreId, ...params });
        const sessionId = typeof response.sessionId === 'string' ? response.sessionId : opts.restoreId;
        return { sessionId, response, restored: true };
      } catch (err) {
        failure = err instanceof Error ? err.message : String(err);
      } finally {
        opts.onReplay(false);
      }
    }
    if (opts.mustRestore) throw new Error(`Could not continue this chat. ${failure}`.trim());
  }

  const response = await agent.request('session/new', params);
  if (typeof response.sessionId !== 'string') throw new Error('ACP session/new did not return a sessionId');
  return { sessionId: response.sessionId, response, restored: false };
}
