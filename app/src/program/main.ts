/**
 * `vibeness --release <folder> [--home <folder>] [--port <n>] [--agent "<command>"] [--for-window] [--unsigned]`
 *
 * `--for-window`: started by the shell of the desktop. Ends with it, and does for itself what a terminal does.
 * `--unsigned`: also runs releases that nobody has signed, for development.
 *
 * `vibeness --serve --release <folder> [--direct https://…] [--name <name>] [--folder <folder>]`
 *
 * On a server: no window, and desktops that were let in may work here. It is reached through the relay of the user once it knows
 * that, or at the address of `--direct`, where something with a certificate leads to the port. In another terminal:
 * `vibeness relay <link>`, `pair [direct|relay]`, `devices` and `revoke <device>`, each with `--home` if it is not the usual one.
 *
 * `vibeness --relay --at http://203.0.113.7:1530 [--port <n>]`
 *
 * The relay itself, on a server that is reached from the internet: see `relay/serve.ts`.
 */
import os from 'node:os';
import path from 'node:path';
import { checkRelayUrl, relayText } from '../hosts/own-relay.ts';
import { isFree, keptPort, likeInTerminal } from '../platform/packaged.ts';
import { relayKeyIn, startRelay } from '../relay/serve.ts';
import { Program } from './program.ts';
import { announce, firstStep, isCommand, run } from './serve.ts';

/** The public key of whoever makes releases. The build of the application puts it in; without one, no other release runs. */
declare const RELEASE_KEY: string | undefined;
// On a server it is not compiled, and gets the key of the desktop that has set it up: `--key`. That does not replace one that is built in.

const option = (name: string) => {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
};
const home = path.resolve(option('home') ?? process.env.VIBENESS_HOME ?? path.join(os.homedir(), '.vibeness'));
// Compiled, the first argument is the program itself, too.
const [, , command, argument] = process.argv;
if (isCommand(command)) {
  await run(command, home, argument?.startsWith('--') ? undefined : argument).then(
    (text) => console.log(text),
    (error: Error) => {
      console.error(error.message);
      process.exit(1);
    },
  );
  process.exit(0);
}
if (process.argv.includes('--relay')) {
  try {
    const at = option('at');
    if (!at) throw new Error('Say at which address this server is reached');
    const url = checkRelayUrl(at);
    const { protocol, port: said } = new URL(url);
    const isPlain = protocol === 'http:';
    const key = relayKeyIn(home);
    // With a certificate, something in front of it leads here, from this computer.
    const { port } = startRelay({ key, port: Number(option('port') ?? ((isPlain && (said || 80)) || 1530)), ...(!isPlain && { hostname: '127.0.0.1' }) });
    console.log(`The relay listens at port ${port} and is reached at ${url}. Its link, for Settings → Remote hosts in Vibeness:\n\n${relayText({ url, key })}`);
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : error}\nUsage: vibeness --relay --at <http://its address:1530> [--port <n>] [--home <folder>]`);
    process.exit(1);
  }
  await new Promise(() => {});
}
const release = option('release');
const agent = option('agent')?.split(' ');
const forWindow = process.argv.includes('--for-window');
const isServer = process.argv.includes('--serve');
if (!release) {
  console.error('Usage: vibeness --release <folder> [--agent "<command>"] [--home <folder>] [--port <n>] [--for-window | --serve [--direct <https://…>] [--name <name>] [--folder <folder>]] [--unsigned]');
  process.exit(1);
}
// Neither Finder nor a service manager gives it what a terminal would.
if (forWindow || isServer) likeInTerminal(process.env);
const program = new Program({
  release: path.resolve(release),
  home,
  // Something else may have the usual one, such as the Vibeness of another user of this server.
  port: Number(option('port') ?? (forWindow || (isServer && !(await isFree(1520))) ? await keptPort(home) : 1520)),
  agent: agent && { command: agent[0]!, args: agent.slice(1) },
  ...(isServer && { serve: { name: option('name') ?? os.hostname().replace(/\.local$/, ''), direct: option('direct'), folder: path.resolve(option('folder') ?? os.homedir()) } }),
  token: process.env.VIBENESS_TOKEN,
  key: typeof RELEASE_KEY === 'string' ? RELEASE_KEY : option('key'),
  unsigned: process.argv.includes('--unsigned'),
  log: (text) => console.error(`[program] ${text}`),
});
// Agents inherit the environment, and this key is not for them.
delete process.env.VIBENESS_TOKEN;

let ending = false;
let unannounce = () => {};
const end = () => {
  if (ending) return;
  ending = true;
  unannounce();
  void program.stop().then(() => process.exit(0));
};
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, end);
// The shell holds the other end. The system closes it also for one that has crashed, and nobody is left behind.
if (forWindow) process.stdin.once('end', end).resume();

try {
  await program.start();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
if (!isServer) console.log(`${program.url}/#${program.token}`);
else {
  unannounce = announce(home, program.url, program.token);
  console.log(`Vibeness serves ${home} at ${program.url}`);
  const next = await firstStep(home, option('direct') !== undefined);
  if (next) console.log(`\n${next}`);
}
