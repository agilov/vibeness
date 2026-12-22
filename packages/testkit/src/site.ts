import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { REPO_ROOT } from './core.ts';

export interface FakeSite {
  origin: string;
  /** What the user passes to `npx vibeness`. */
  address: string;
  /** Replaces the answer of the address. */
  offer: Record<string, unknown>;
  /** Resolves when the command has sent its link. */
  link: Promise<string>;
  /** Tools called through the site's MCP server. */
  calls: Array<{ name: string; args: unknown }>;
  stop(): void;
}

const MCP_TOKEN = 'Bearer editor-session';
const TOOLS = [
  {
    name: 'set_tempo',
    description: 'Set the tempo of the open project, in beats per minute.',
    inputSchema: { type: 'object', properties: { bpm: { type: 'number' } }, required: ['bpm'] },
  },
];

/** A website that works with `npx vibeness <address>` and has an MCP server of its own. */
export async function startSite(relayUrl: string): Promise<FakeSite> {
  let gotLink!: (link: string) => void;
  const link = new Promise<string>((resolve) => {
    gotLink = resolve;
  });
  const calls: FakeSite['calls'] = [];

  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const send = (status: number, data?: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(data === undefined ? undefined : JSON.stringify(data));
    };
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<!doctype html><title>Editor</title>');
      return;
    }
    if (req.url === '/client.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript' });
      res.end(readFileSync(path.join(REPO_ROOT, 'packages/cli/dist/client.js')));
      return;
    }
    if (req.url === '/connect/CODE') {
      if (req.method === 'GET') return send(200, site.offer);
      gotLink((JSON.parse(body) as { link: string }).link);
      return send(200, {});
    }
    if (req.url !== '/mcp') return send(404, {});
    if (req.headers.authorization !== MCP_TOKEN) return send(401, {});
    if (req.method !== 'POST') return send(405, {});

    const msg = JSON.parse(body) as { id?: number; method: string; params?: Record<string, unknown> };
    if (msg.id === undefined) return send(202);
    const reply = (result: unknown) => send(200, { jsonrpc: '2.0', id: msg.id, result });
    if (msg.method === 'initialize') {
      return reply({
        protocolVersion: msg.params?.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'editor', version: '1.0.0' },
      });
    }
    if (msg.method === 'tools/list') return reply({ tools: TOOLS });
    if (msg.method === 'tools/call') {
      calls.push({ name: String(msg.params?.name), args: msg.params?.arguments });
      return reply({ content: [{ type: 'text', text: 'Done' }] });
    }
    return send(200, { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Unknown method' } });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const site: FakeSite = {
    origin,
    address: `${origin}/connect/CODE`,
    offer: { relay: relayUrl, mcp: { url: `${origin}/mcp`, headers: { Authorization: MCP_TOKEN } } },
    link,
    calls,
    stop: () => {
      server.closeAllConnections();
      server.close();
    },
  };
  return site;
}
