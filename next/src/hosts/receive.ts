import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { CoreApi } from '../sdk/internal.ts';
import type { ReleaseCall } from './wire.ts';

type Releases = NonNullable<CoreApi['releases']>;
const MOST_HEAD = 5_000_000;

/**
 * The server's side of being brought to another version. The program looks whether Vibeness has signed it; here it is only
 * collected, and never one that is older. Without an answer to `use`, the core has gone.
 */
export class ReleaseInbox {
  private readonly file: string;
  private offer: { version: string; most: number; had: number; needed: boolean } | null = null;

  constructor(folder: string, private readonly releases: Releases | null) {
    this.file = path.join(folder, `${randomUUID()}.release`);
  }

  async answer(call: ReleaseCall, data: Buffer | null): Promise<object> {
    const { releases } = this;
    if (!releases) throw new Error('This server has no program that could change its version');
    if (call.release === 'offer') {
      this.close();
      const { head } = call;
      if (typeof head !== 'string' || head.length > MOST_HEAD) throw new Error('This is not a release of Vibeness');
      const { version, newer, unfit, installed, size } = await releases.look(head);
      if (!newer) throw new Error(`Version ${version} is not newer than what runs on the server`);
      if (unfit) throw new Error(`${unfit}. Install the new program on the server`);
      const reason = (await releases.known()).passed[version];
      if (reason !== undefined && call.again !== true) throw new Error(reason ? `It did not start there: ${reason}` : 'The server has gone back from it');
      this.offer = { version, most: size + MOST_HEAD, had: 0, needed: !installed || reason !== undefined };
      mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
      if (this.offer.needed) writeFileSync(this.file, '', { mode: 0o600 });
      return { need: this.offer.needed };
    }
    const { offer } = this;
    if (!offer) throw new Error('No release was offered');
    if (call.release === 'part') {
      if (!data) throw new Error('There is nothing in it');
      if (!offer.needed || (offer.had += data.length) > offer.most) {
        this.close();
        throw new Error('This is more than belongs to the release');
      }
      appendFileSync(this.file, data);
      return { had: offer.had };
    }
    if (call.release !== 'use') throw new Error('Unknown');
    try {
      if (offer.needed && (await releases.install(this.file)) !== offer.version) throw new Error('This is another release than the one that was offered');
    } finally {
      this.close();
    }
    await releases.use(offer.version);
    return {};
  }

  close(): void {
    this.offer = null;
    rmSync(this.file, { force: true });
  }
}
