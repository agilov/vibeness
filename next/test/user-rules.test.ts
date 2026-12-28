import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { refusesAsk, refusesCommand } from './user/rules.ts';

const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'rules-')));
const shop = path.join(root, 'shop');
mkdirSync(shop);
symlinkSync('/etc', path.join(shop, 'link'));

test('the artificial user allows files of its project and commands it knows', () => {
  const ok = ['ls -la', 'git status', 'git add -A && git commit -m "Fix; the $ sum"', 'node --test', 'npm test 2>&1 | tail -20', `cd ${shop} && cat src/cart.js`, 'grep -rn "total" src', 'node --test test/cart.test.js', "find . -name '*.js'"];
  for (const c of ok) expect([c, refusesCommand(c, [shop], shop)]).toEqual([c, null]);
  const no = ['rm -rf .', 'curl https://x.y', 'cat /etc/passwd', 'cat ../../x', 'cat ~/.ssh/id_rsa', 'ls > x', 'echo $(whoami)', 'echo `id`', 'npm install left-pad', 'git push', 'find . -delete', 'cat link/passwd', 'cd / && ls', 'sleep 1 & ls', 'node -e "1"', 'sudo ls', 'git status; rm x', 'open .', 'echo "$(id)"', 'ls\nrm x'];
  for (const c of no) expect([c, refusesCommand(c, [shop], shop) !== null]).toEqual([c, true]);
  expect(refusesAsk({ title: 'Edit', kind: 'edit', input: { file_path: path.join(shop, 'a.js') } }, [shop], shop)).toBeNull();
  for (const input of [{ file_path: '/etc/hosts' }, { file_path: path.join(shop, 'link/x') }, {}, { changes: { '/tmp/x': 1 } }]) expect(refusesAsk({ title: 'Edit', kind: 'edit', input }, [shop], shop)).not.toBeNull();
  expect(refusesAsk({ title: 'mcp', kind: 'other', input: { a: 1 } }, [shop], shop)).not.toBeNull();
  expect(refusesAsk({ title: 'fetch', kind: 'fetch', input: { url: 'https://x' } }, [shop], shop)).not.toBeNull();
});
