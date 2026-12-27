import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/** From one format to the next: the first step makes format 2 of format 1. */
export type Step = (old: any) => unknown;

interface Kept {
  v: number;
  value: unknown;
}
const isKept = (value: any): value is Kept => typeof value === 'object' && value !== null && Number.isInteger(value.v) && 'value' in value && Object.keys(value).length === 2;

function read(file: string): Kept {
  try {
    const found = JSON.parse(readFileSync(file, 'utf8'));
    return isKept(found) ? found : { v: 1, value: found };
  } catch (error) {
    throw new Error(`Its data is damaged: ${file} (${error instanceof Error ? error.message : error})`);
  }
}

/** Whole or not at all. */
export function writeData(file: string, value: unknown, steps: Step[] = []): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify({ v: steps.length + 1, value }));
  renameSync(`${file}.tmp`, file);
}

/**
 * Reads what a feature has kept, also from another version of it. Older data goes through the steps, after a copy was
 * made. Newer data cannot be understood: it is put aside, and the copy from before the update is used. Where there is
 * none, the feature does not start, and nothing is touched.
 */
export function readData<T>(file: string, initial: T, steps: Step[], note: (text: string) => void): T {
  if (!existsSync(file)) return initial;
  const format = steps.length + 1;
  const copyOf = (v: number | string) => file.replace(/\.json$/, `.v${v}.json`);
  let kept = read(file);
  if (kept.v > format) {
    if (!existsSync(copyOf(format))) throw new Error(`Its data was written by a newer version of it (format ${kept.v}, this one knows ${format}). Nothing was changed.`);
    const before = read(copyOf(format));
    const aside = copyOf(`${kept.v}-${Date.now()}`);
    renameSync(file, aside);
    writeData(file, before.value, steps);
    note(`This older version works with its data from before the update. What came later is in ${aside}`);
    kept = before;
  }
  if (kept.v === format) return kept.value as T;
  let { value } = kept;
  try {
    for (const step of steps.slice(kept.v - 1)) value = step(value);
  } catch (error) {
    throw new Error(`Its data could not be brought to format ${format}, and is as it was: ${error instanceof Error ? error.message : error}`);
  }
  copyFileSync(file, copyOf(kept.v));
  writeData(file, value, steps);
  return value as T;
}
