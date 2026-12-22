#!/usr/bin/env node
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createGuestLink, loadOrCreateDaemonIdentity, RelayDaemonClient } from '@vibeness/desktop/daemon';
import type { GuestAgentId } from '@vibeness/desktop/guest-session';
import { GuestChats, GuestStore } from '@vibeness/desktop/guests';
import { detectProvidersStatus } from '@vibeness/desktop/providers';
import { ThreadRegistry } from '@vibeness/desktop/thread-registry';
import { fetchOffer, sendLink } from './offer.ts';

const AGENTS: Record<string, GuestAgentId> = { claude: 'claude', codex: 'codex', antigravity: 'agy' };

const USAGE = `Connects a website to an AI agent on this computer.

  npx vibeness <address> [--agent claude|codex|antigravity]

The website shows the address to use. It gets one chat with the agent (Claude Code
unless you choose another), and the agent gets the website's own tools: no files, no commands, no internet. Ctrl+C ends the access.`;

/** Stops the program with a message for the user instead of a stack trace. */
class Problem extends Error {}

/** Returns the name of the agent once it is ready to work. */
async function requireAgent(id: GuestAgentId): Promise<string> {
  const agent = (await detectProvidersStatus(true)).find((p) => p.id === id);
  if (!agent?.installed) {
    throw new Problem(`${agent?.name ?? id} is not installed. Install it and run this again:\n\n  ${agent?.installCommand}`);
  }
  if (!agent.loggedIn) {
    throw new Problem(`${agent.name} is not signed in. Sign in and run this again:\n\n  ${agent.loginCommand}`);
  }
  return agent.name;
}

async function connect(address: string, agent: GuestAgentId): Promise<void> {
  // Settings of the `npx` that runs this would confuse the `npx` that starts the agent's adapter.
  for (const name of Object.keys(process.env)) {
    if (/^npm_/i.test(name)) delete process.env[name];
  }

  const offer = await fetchOffer(address);
  const agentName = await requireAgent(agent);

  // Nothing but the chat in the agent's own history outlives the command. A home of its own also keeps it apart from a running Vibeness app.
  const home = mkdtempSync(path.join(os.tmpdir(), 'vibeness-'));
  process.env.VIBENESS_HOME = home;
  const threads = new ThreadRegistry(home, () => null, undefined, path.join(home, 'threads.json'));
  const guests = new GuestChats(new GuestStore(home), () => threads);
  const identity = await loadOrCreateDaemonIdentity(home);
  const relay = new RelayDaemonClient({
    identity,
    // A website never gets the HTTP API, so there is no server behind this one.
    localPort: 0,
    localToken: '',
    relayUrl: offer.relay,
    homeDir: home,
    guests,
    log: () => {},
  });

  let grantId = '';
  let closing = false;
  const close = async (code: number) => {
    if (closing) return;
    closing = true;
    if (grantId) guests.revoke(grantId);
    await new Promise((r) => setTimeout(r, 200)); // lets the website hear about it
    relay.stop();
    threads.dispose();
    rmSync(home, { recursive: true, force: true });
    process.exit(code);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.on(signal, () => {
      console.log('\nAccess ended.');
      void close(0);
    });
  }

  try {
    relay.start();
    const deadline = Date.now() + 15_000;
    while (!relay.isConnected()) {
      if (Date.now() > deadline) throw new Problem('No connection to the relay. Check the internet and try again.');
      await new Promise((r) => setTimeout(r, 100));
    }
    const { grant, secret } = guests.store.create({
      origin: offer.origin,
      workspace: home,
      profileId: 'default',
      agent,
      tools: 'site',
      mcpServers: [],
      siteMcp: offer.mcp,
    });
    grantId = grant.id;
    await sendLink(offer, createGuestLink(identity, offer.relay, secret));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    await close(1);
    return;
  }

  console.log(`${offer.origin} can now chat with ${agentName} on this computer.

  It can use   the tools of ${offer.origin}
  It cannot    open files, run commands or use the internet

Go back to the website. Keep this window open; Ctrl+C ends the access.`);

  // The website is told only that something failed; the reason belongs here.
  let lastError: string | null = null;
  setInterval(() => {
    const id = guests.store.get(grantId)?.threadId;
    const error = (id && threads.findThread(id)?.manager.getSnapshot().error) || null;
    if (error && error !== lastError) console.error(`\n${agentName}: ${error}`);
    lastError = error;
  }, 500);

  const timer = setInterval(() => {
    const grant = guests.store.get(grantId);
    if (!grant) {
      console.log('The website did not connect in time. Get a new command there.');
      void close(1);
    } else if (grant.client) {
      console.log('\nConnected.');
      clearInterval(timer);
    }
  }, 500);
}

function parseArguments(args: string[]): { address: string; agent: GuestAgentId } | null {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { agent: { type: 'string', default: 'claude' } },
    });
    const agent = Object.hasOwn(AGENTS, values.agent) ? AGENTS[values.agent] : undefined;
    return agent && positionals.length === 1 ? { address: positionals[0], agent } : null;
  } catch {
    return null;
  }
}

const input = parseArguments(process.argv.slice(2));
if (!input) {
  console.log(USAGE);
  process.exit(process.argv.includes('--help') || process.argv.includes('-h') ? 0 : 1);
}
connect(input.address, input.agent).catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
