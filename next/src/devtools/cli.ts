#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { startProxy } from './proxy.ts';

const HELP = `Vibeness Web DevTools in front of any local server

  vibeness-devtools --proxy http://localhost:3000 [--port 4173] [--cwd <folder>]

  --proxy, -p   the server that is running
  --port        where to open it with DevTools (4173)
  --cwd         the project that the agent works in (this folder)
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
      options: { proxy: { type: 'string', short: 'p' }, port: { type: 'string', default: '4173' }, cwd: { type: 'string', default: '.' }, home: { type: 'string' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } },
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
const target = values.proxy ?? positionals[0] ?? fail(HELP);
const port = Number(values.port);
if (!Number.isInteger(port) || port < 0 || port > 65_535) fail(`${values.port} is no port`);
const project = path.resolve(values.cwd);
try {
  const { url, stop } = await startProxy({ target: /^https?:/.test(target) ? target : `http://${target}`, port, project, home: values.home });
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
