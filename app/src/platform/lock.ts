import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
};
const startOfComputer = () => Date.now() - os.uptime() * 1000;

/** Two programs on one home would both write its journals. Returns how to let go. */
export function lockHome(home: string): () => void {
  const file = path.join(home, 'lock');
  mkdirSync(home, { recursive: true });
  for (let tries = 0; tries < 2; tries++) {
    try {
      writeFileSync(file, JSON.stringify({ pid: process.pid, at: Date.now() }), { flag: 'wx' });
      return () => rmSync(file, { force: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      let other: { pid?: number; at?: number } = {};
      try {
        other = JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        // Cut off by a crash.
      }
      // After a new start of the computer, the number belongs to somebody else.
      if (other.pid && other.pid !== process.pid && (other.at ?? 0) > startOfComputer() && isAlive(other.pid)) throw new Error(`Another Vibeness (process ${other.pid}) uses ${home}`);
      rmSync(file, { force: true });
    }
  }
  throw new Error(`${home} cannot be locked`);
}
