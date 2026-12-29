import { expect, test } from 'bun:test';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { watchFolder } from '../src/platform/watch.ts';
import { drop, temp, until } from './help.ts';

for (const looks of [undefined, true])
  test(`a change is told, also in a folder that was not there before${looks ? ', by looking again and again' : ''}`, async () => {
    const folder = temp();
    let count = 0;
    const watcher = watchFolder(folder, () => count++, looks);
    await Bun.sleep(300);
    const tells = async (what: string, work: () => void) => {
      await Bun.sleep(200);
      const before = count;
      work();
      await until(what, () => count > before);
    };
    const [one, two] = [path.join(folder, 'one'), path.join(folder, 'two')];
    await tells('a new folder', () => mkdirSync(path.join(one, 'deep'), { recursive: true }));
    await tells('a file in it', () => writeFileSync(path.join(one, 'deep/a.ts'), '1'));
    await tells('its change', () => writeFileSync(path.join(one, 'deep/a.ts'), '2'));
    await tells('another name', () => renameSync(one, two));
    await tells('a file under the other name', () => writeFileSync(path.join(two, 'deep/a.ts'), '3'));
    // Gone, and there again under the same name.
    await tells('its end', () => rmSync(two, { recursive: true }));
    await tells('the same once more', () => mkdirSync(two));
    await tells('a file in the second one', () => writeFileSync(path.join(two, 'b.ts'), '1'));
    await Bun.sleep(900);
    watcher.close();
    const last = count;
    writeFileSync(path.join(two, 'b.ts'), '2');
    await Bun.sleep(1_000);
    expect(count).toBe(last);
    drop(folder);
  }, 20_000);
