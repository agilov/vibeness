#!/usr/bin/env node
/**
 * Every executable of a fake world is a tiny wrapper around this file:
 *   node fake-cli.mjs <command> [...args]
 *
 * It imitates just enough of the real CLIs for Vibeness to run its production code paths:
 * login status, login, the ACP adapters, package managers and native folder dialogs.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [command = '', ...args] = process.argv.slice(2);
const line = args.join(' ');
const WORLD = process.env.VIBENESS_WORLD_DIR ?? '';
const home = os.homedir();

const authFiles = {
  claude: path.join(process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), '.fake-auth.json'),
  codex: path.join(process.env.CODEX_HOME || path.join(home, '.codex'), '.fake-auth.json'),
};
const agyDir = path.join(home, '.gemini', 'antigravity');

function login(harness, account) {
  mkdirSync(path.dirname(authFiles[harness]), { recursive: true });
  writeFileSync(authFiles[harness], JSON.stringify(account));
}

function install(harness) {
  const { installHarness } = JSON.parse(readFileSync(path.join(WORLD, 'install.json'), 'utf8'));
  for (const [file, script] of Object.entries(installHarness[harness])) {
    writeFileSync(path.join(WORLD, 'bin', file), script, { mode: 0o755 });
  }
  console.log(`Installed ${harness} (fake)`);
}

const PACKAGES = [
  [/claude-code|claude-agent-acp|claude\.ai\/install/, 'claude'],
  [/@openai\/codex|codex-acp|codex\/install/, 'codex'],
  [/@google\/antigravity/, 'agy'],
];
const packageOf = (text) => PACKAGES.find(([re]) => re.test(text))?.[1];

function offline() {
  console.error(`${command}: network is disabled in the fake world (${line})`);
  process.exit(1);
}

switch (command) {
  case 'claude':
    if (line === 'auth status') {
      const account = existsSync(authFiles.claude)
        ? JSON.parse(readFileSync(authFiles.claude, 'utf8'))
        : null;
      console.log(JSON.stringify(account ? { loggedIn: true, ...account } : { loggedIn: false }));
    } else if (line === 'auth login') {
      login('claude', { email: 'fake@vibeness.test', subscriptionType: 'max' });
      console.log('Signed in as fake@vibeness.test');
    } else if (line === 'auth logout') {
      rmSync(authFiles.claude, { force: true });
    } else {
      console.log('2.0.0 (fake Claude Code)');
    }
    break;

  case 'codex':
    if (line === 'login status') {
      if (!existsSync(authFiles.codex)) {
        console.error('Not signed in');
        process.exit(1);
      }
      console.log('Logged in using a fake account');
    } else if (line === 'login') {
      login('codex', {});
      console.log('Logged in');
    } else if (line === 'mcp list --json') {
      console.log(JSON.stringify([{ name: 'mail', enabled: true }]));
    } else if (line === 'logout') {
      rmSync(authFiles.codex, { force: true });
    } else {
      console.log('codex-cli 1.0.0 (fake)');
    }
    break;

  case 'agy':
    if (args[0] === 'acp') {
      await import('./fake-agent.mjs');
    } else if (line === 'login --status') {
      process.exit(existsSync(agyDir) ? 0 : 1);
    } else if (line === 'logout') {
      rmSync(agyDir, { recursive: true, force: true });
    } else if (line === '--version') {
      console.log('agy 1.0.0 (fake)');
    } else {
      mkdirSync(agyDir, { recursive: true });
      console.log('Signed in (fake Antigravity)');
    }
    break;

  case 'claude-agent-acp':
  case 'codex-acp':
    await import('./fake-agent.mjs');
    break;

  case 'npm':
  case 'pnpm':
  case 'brew': {
    const harness = /\b(install|add)\b/.test(line) ? packageOf(line) : undefined;
    if (!harness) offline();
    install(harness);
    break;
  }

  // `curl … | bash` installers: print a script that installs the fake CLI.
  case 'curl': {
    const harness = packageOf(line);
    if (!harness) offline();
    console.log(`npm install -g ${{ claude: '@anthropic-ai/claude-code', codex: '@openai/codex' }[harness]}`);
    break;
  }

  // Native folder dialogs answer with the folder chosen in the world settings.
  case 'osascript':
  case 'zenity': {
    const { pickDirectory } = JSON.parse(readFileSync(path.join(WORLD, 'settings.json'), 'utf8'));
    if (!pickDirectory) process.exit(1);
    console.log(pickDirectory);
    break;
  }

  default:
    offline();
}
