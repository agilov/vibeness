import { existsSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { feature } from '@vibeness/sdk';

export default feature((v) => {
  const done = v.state('done', false);
  // Who has chats has begun, here or elsewhere.
  const look = () => done.get() || (v.chats.list.get().length > 0 && done.set(true));
  look();
  v.chats.list.subscribe(look);
  v.action('finish', () => done.set(true));
  /** The folder as it is on the disk. It is made if only its last part is missing: more than that is a mistake in the path. */
  v.action('folder', ({ folder }: { folder: string }, client) => {
    if (client.kind !== 'owner') throw new Error('Only in the window of the owner');
    const at = path.resolve(folder.trim().replace(/^~(?=$|[\\/])/, os.homedir()));
    if (!existsSync(at)) {
      if (!existsSync(path.dirname(at))) throw new Error(`There is no folder ${path.dirname(at)}`);
      mkdirSync(at);
    }
    return at;
  });
});
