/**
 * Setting up servers over SSH, by hand: `bun test/real-server.ts [systemd|user|plain|alpine …] [--keep]`. The servers are containers of
 * Docker, one of them becomes the relay, and the tools are called by the fake agent.
 */
import path from 'node:path';
import { $ } from 'bun';
import { chatOf, drop, freePort, startCore, temp, textOf, until } from './help.ts';
import { publish, serve } from './published.ts';

const PASSWORD = 'p$ss "w0rd';
const wanted = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const KINDS: Record<string, { user: string; systemd: boolean; alpine?: boolean }> = {
  systemd: { user: 'root', systemd: true },
  user: { user: 'ann', systemd: true },
  plain: { user: 'ann', systemd: false },
  alpine: { user: 'root', systemd: false, alpine: true },
};
const folder = temp();
const say = (what: string, ok: boolean, more = '') => (console.log(`${ok ? 'ok  ' : 'FAIL'} ${what} ${more}`), ok || (process.exitCode = 1));
await Promise.all([
  $`docker build -q -t vibeness-test-server ${path.join(import.meta.dir, 'server')}`.quiet(),
  $`docker build -q -t vibeness-test-server:alpine -f ${path.join(import.meta.dir, 'server/Alpine')} ${path.join(import.meta.dir, 'server')}`.quiet(),
]);
// What `ssh` learns of these servers must not get into the files of the user.
const real = Bun.which('ssh')!;
await Bun.write(path.join(folder, 'bin/ssh'), `#!/bin/sh\nexec ${real} -F /dev/null -o UserKnownHostsFile=${folder}/known "$@"\n`);
await $`chmod 755 ${path.join(folder, 'bin/ssh')}`;
process.env.PATH = `${folder}/bin:${process.env.PATH}`;
// What is on https://vibeness.app and on GitHub. The desktop is of a newer version than what the servers get, and brings them to it.
const { key } = await publish(folder);
const published = await serve(folder);
const base = `http://127.0.0.1:${published.port}`;
Object.assign(process.env, { VIBENESS_INSTALLER: `${base}/install.sh`, VIBENESS_FROM: `${base}/one`, VIBENESS_KEY: key, VIBENESS_BUN_FROM: `${base}/bun` });
const home = path.join(folder, 'desk');
const desk = await startCore({ release: path.join(folder, 'two.release'), version: '1.1.0', home, hosts: true });
const { owner } = desk;

const names: string[] = [];
const kinds = Object.keys(KINDS).filter((kind) => wanted.length === 0 || wanted.includes(kind));
// One that is not started anew while the others need it, if there is one.
const relayKind = kinds.find((kind) => !KINDS[kind]!.systemd) ?? kinds[0];
const relay = Promise.withResolvers<void>();
await Promise.all(
  kinds.map(async (kind) => {
    const { user, systemd, alpine } = KINDS[kind]!;
    const port = await freePort();
    const name = `vibeness-test-${kind}`;
    names.push(name);
    await $`docker rm -f ${name}`.quiet().nothrow();
    const ssh = `sed -i "s/^#*Port .*/Port ${port}/" /etc/ssh/sshd_config; ssh-keygen -A >/dev/null`;
    if (systemd) await $`docker run -d --name ${name} --hostname ${name} --privileged --network host ${'vibeness-test-server'} sh -c ${`${ssh}; exec /sbin/init`}`.quiet();
    else await $`docker run -d --name ${name} --hostname ${name} --network host ${alpine ? 'vibeness-test-server:alpine' : 'vibeness-test-server'} sh -c ${`${ssh}; exec /usr/sbin/sshd -D -e`}`.quiet();
    const start = Date.now();
    try {
      await until('ssh', () => Bun.connect({ hostname: '127.0.0.1', port, socket: { data() {} } }).then((s) => (s.end(), true), () => false), 20_000);
      await Bun.sleep(1_500);
      const chat = await owner.call<string>('hosts.connect', { address: `127.0.0.1:${port}`, user, password: PASSWORD });
      const tool = async (text: string): Promise<string> => {
        for (;;) {
          const before = chatOf(home, chat).messages.length;
          await owner.call('chats.send', { chat, text });
          await until(text, () => chatOf(home, chat).messages.length >= before + 2 && !chatOf(home, chat).run?.working, 50_000);
          const answer = textOf(chatOf(home, chat));
          if (!answer.startsWith('Not finished yet')) return answer;
          console.log(`     ${kind}: ${answer.split('\n')[0]}`);
        }
      };
      const look = await tool('tool hosts_look {}');
      say(`${kind}: seen`, look.includes('is not there'), look.split('\n').slice(0, 2).join(' | '));
      // What an agent does when it reads the error.
      if (alpine) {
        const without = await tool('tool hosts_install {}');
        say(`${kind}: says what is missing`, without.includes('curl is missing'), without);
        await tool('tool hosts_run {"command":"apk add --no-cache curl"}');
        const packages = await tool('tool hosts_install {}');
        say(`${kind}: and what else`, packages.includes('apk add libstdc++ libgcc'), packages);
        await tool('tool hosts_run {"command":"apk add --no-cache libstdc++ libgcc"}');
      }
      const install = await tool(`tool hosts_install {"name":"${kind}"}`);
      if (!say(`${kind}: installed`, install.includes('runs there now'), install.includes('runs there now') ? `${Math.round((Date.now() - start) / 1000)} s` : install)) return;
      const again = await tool('tool hosts_install {}');
      say(`${kind}: a second time changes nothing`, again.includes('runs there now'));
      if (kind === relayKind) {
        const unreached = await tool('tool hosts_relay {"at":"http://nowhere.invalid:1531"}');
        say(`${kind}: says that its relay is not reached`, unreached.includes('does not reach it'), unreached);
        const made = await tool('tool hosts_relay {"at":"http://127.0.0.1:1530"}');
        say(`${kind}: is the relay`, made.includes('is reached at http://127.0.0.1:1530'), made);
        relay.resolve();
      } else await relay.promise;
      const connect = await tool('tool hosts_connect {}');
      say(`${kind}: connected`, connect.includes('Connected'), connect.replaceAll('\n', ' '));
      const host = (await owner.states())['base.hosts'].find((h: any) => h.name === kind);
      say(`${kind}: online`, host?.state === 'online', host?.platform);
      const isBrought = () => owner.states().then((all) => all['base.hosts'].find((h: any) => h.name === kind)?.version === '1.1.0');
      say(`${kind}: brought to the version of the desktop, which our key has signed`, await until('the version', isBrought, 20_000).then(() => true, () => false));
      if (user !== 'root') {
        const said = await tool('tool hosts_run {"command":"id -u","sudo":true}');
        say(`${kind}: sudo with the password`, /^0$/m.test(said));
      }
      // One that is installed afterwards is found, also one that is no part of the usual ones.
      await tool('tool hosts_run {"command":"mkdir -p ~/.local/bin; for one in agy pi npx; do printf \'#!/bin/sh\\n\' > ~/.local/bin/$one; chmod 755 ~/.local/bin/$one; done"}');
      await Bun.sleep(11_000);
      const found = await tool('tool hosts_connect {}');
      say(`${kind}: agents that came later are found`, /Antigravity: installed/.test(found) && /Pi: installed/.test(found), found.split('\n').slice(2).join(' '));
      const seen = await tool('tool hosts_look {}');
      const called = await tool('tool hosts_run {"command":"command -v agy pi"}');
      say(`${kind}: a command finds the programs that were seen`, /Programs there: .*agy.*pi/.test(seen) && /\.local\/bin\/agy/.test(called), `${seen}\n${called}`);
      const strange = await tool('tool hosts_run {"command":"find ~/.vibeness/program ! -user $(id -un) | wc -l"}');
      say(`${kind}: all of it belongs to the user there`, /^0$/m.test(strange.split('\n').slice(1).join('\n')), strange);
      const service = await tool('tool hosts_run {"command":"systemctl is-enabled vibeness 2>&1 || systemctl --user is-enabled vibeness 2>&1 || crontab -l"}');
      say(`${kind}: comes back after a new start`, /\nenabled|@reboot/.test(service), service.split('\n').at(-1));
      const journal = await Bun.file(path.join(home, 'data/chats', `${chat}.jsonl`)).text();
      say(`${kind}: the password is in no file`, !journal.includes('w0rd') && !(await $`grep -rl w0rd ${home}`.nothrow().text()).trim());
      if (systemd) {
        await $`docker restart ${name}`.quiet();
        await until('it is back', async () => (await owner.states())['base.hosts'].find((h: any) => h.name === kind)?.state === 'online', 40_000).then(() => say(`${kind}: back after a new start of the server`, true), () => say(`${kind}: back after a new start of the server`, false));
      }
    } catch (error) {
      say(`${kind}: ${error}`, false);
    } finally {
      relay.resolve();
    }
  }),
);
if (!process.argv.includes('--keep')) for (const name of names) await $`docker rm -f ${name}`.quiet().nothrow();
await desk.stop();
published.stop();
drop(folder);
process.exit();
