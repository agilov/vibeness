import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';

/** Keeps one key for whatever is sealed with it. */
export interface Keychain {
  /** Null: it has none under this name. Throws if it cannot be asked, as while it is locked. */
  read(name: string): Promise<Buffer | null>;
  make(name: string): Promise<Buffer>;
}

const SERVICE = 'Vibeness';
const NOT_FOUND = 44;

/** The user may be asked for their password, so there is time. */
const security = (args: string[], input = ''): Promise<{ code: number | null; out: string }> =>
  new Promise((resolve, reject) => {
    const child = spawn('security', args, { stdio: ['pipe', 'pipe', 'ignore'], timeout: 120_000 });
    let out = '';
    child.stdout.on('data', (data) => (out += data));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out: out.trim() }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });

/** That of macOS, by its own program. */
export const macKeychain: Keychain = {
  async read(name) {
    const { code, out } = await security(['find-generic-password', '-s', SERVICE, '-a', name, '-w']);
    if (code === NOT_FOUND) return null;
    if (code !== 0 || !/^[0-9a-f]{64}$/.test(out)) throw new Error('The keychain of this Mac does not give the key of the vaults. Unlock it and try again');
    return Buffer.from(out, 'hex');
  },
  async make(name) {
    const key = randomBytes(32);
    // Through its input: everybody on this computer can read the arguments of a program.
    await security(['-i'], `add-generic-password -s ${SERVICE} -a ${name} -w ${key.toString('hex')}\n`);
    // In this mode, it does not say whether it went well.
    if (!(await macKeychain.read(name))?.equals(key)) throw new Error('The keychain of this Mac has not taken the key of the vaults');
    return key;
  },
};

export const keychainHere = (): Keychain | null => (process.platform === 'darwin' ? macKeychain : null);
