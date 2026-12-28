#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { startProxy } from './proxy.ts';
import { isTrusted, trust } from './start.ts';

const HELP = `Vibeness Web DevTools in front of any local server

  vibeness-devtools --proxy http://localhost:3000 [--port 4173] [--cwd <folder>] [--trust]

  --proxy, -p   the server that is running
  --port        where to open it with DevTools (4173)
  --cwd         the project that the agent works in (this folder)
  --trust       run the tools that the project brings along, without asking
  --home        where chats are kept (a folder for this project in ~/.vibeness-next/devtools)
  --help, -h    --version, -v
`;

const fail = (text: string): never => {
  console.error(text);
  process.exit(1);
};

const read = () => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: { proxy: { type: 'string', short: 'p' }, port: { type: 'string', default: '4173' }, cwd: { type: 'string', default: '.' }, home: { type: 'string' }, trust: { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } },
    });
  } catch (error) {
    return fail(`${(error as Error).message}\n\n${HELP}`);
  }
};
const { values, positionals } = read();
if (values.version) {
  console.log(JSON.parse(readFileSync(new URL('../release.json', import.meta.url), 'utf8')).version);
  process.exit(0);
}
if (values.help) {
  console.log(HELP);
  process.exit(0);
}
/** Its tools are code that runs on this computer, and the project may be somebody else's. One without any has nothing to ask about. */
async function mayRun(project: string): Promise<boolean> {
  const tools = ['.vibeness/features', '.vibeness/local/features'].flatMap((place) => {
    const at = path.join(project, place);
    return existsSync(at) ? readdirSync(at).filter((id) => existsSync(path.join(at, id, 'feature.json'))) : [];
  });
  if (tools.length === 0 || isTrusted(project)) return true;
  const what = `This project brings tools for Vibeness (${tools.join(', ')}). They are programs, and run on this computer.`;
  if (!process.stdin.isTTY) {
    console.warn(`\n  ${what}\n  They stay off. Start with --trust to run them.\n`);
    return false;
  }
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await lines.question(`\n  ${what}\n  Run them, now and from now on? [y/N] `);
  lines.close();
  if (!/^y(es)?$/i.test(answer.trim())) return false;
  trust(project);
  return true;
}

const target = values.proxy ?? positionals[0] ?? fail(HELP);
const port = Number(values.port);
if (!Number.isInteger(port) || port < 0 || port > 65_535) fail(`${values.port} is no port`);
const project = path.resolve(values.cwd);
try {
  const trust = values.trust || (await mayRun(project));
  const { url, stop } = await startProxy({ target: /^https?:/.test(target) ? target : `http://${target}`, port, project, home: values.home, trust });
  console.log(`\n  ${url}  is  ${target}  with Vibeness Web DevTools\n  The agent works in ${project}\n`);
  let ending = false;
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.on(signal, () => {
      // Asked twice, it goes at once.
      if (ending) process.exit(1);
      ending = true;
      void stop().finally(() => process.exit(0));
    });
} catch (error) {
  fail((error as NodeJS.ErrnoException).code === 'EADDRINUSE' ? `Port ${port} is taken. Choose another with --port` : (error as Error).message);
}
