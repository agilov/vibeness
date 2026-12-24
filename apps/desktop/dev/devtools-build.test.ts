import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { needsBuild } from './devtools-build';

test('Web DevTools is built again after any of its code has changed', () => {
  const repo = mkdtempSync(path.join(tmpdir(), 'vibeness-build-'));
  const write = (file: string, seconds: number) => {
    const full = path.join(repo, 'packages', file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, '');
    utimesSync(full, seconds, seconds);
  };
  try {
    write('devtools/src/core/a.ts', 100);
    expect(needsBuild(repo)).toBe(true);
    write('devtools/dist/index.js', 200);
    write('devtools/dist/panel/devtools-panel.html', 200);
    expect(needsBuild(repo)).toBe(false);
    write('agent-core/src/moves.ts', 300);
    expect(needsBuild(repo)).toBe(true);
    // Only the panel was built.
    write('devtools/dist/panel/devtools-panel.html', 400);
    expect(needsBuild(repo)).toBe(true);
    write('devtools/dist/index.js', 400);
    expect(needsBuild(repo)).toBe(false);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
