import { cpSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { $ } from 'bun';

const root = path.join(import.meta.dir, '..');
process.chdir(root);
rmSync('dist', { recursive: true, force: true });
await $`bun build src/cli.ts --target=node --outfile dist/cli.js`.quiet();
if (/['"]bun:/.test(readFileSync('dist/cli.js', 'utf8'))) {
  throw new Error('dist/cli.js needs Bun, but `npx vibeness` runs on Node. Look for a new import in the server of the app.');
}
await $`bun build src/client.ts --target=browser --outfile dist/client.js`.quiet();

// Only client.d.ts is published, so it must not need the private workspace packages.
await $`bun x tsc src/client.ts --declaration --emitDeclarationOnly --skipLibCheck --target es2022 --module esnext --moduleResolution bundler --allowImportingTsExtensions --lib es2022,dom,dom.iterable --rootDir ../.. --outDir dist/types`.quiet();
cpSync('dist/types/packages/cli/src/client.d.ts', 'dist/client.d.ts');
rmSync('dist/types', { recursive: true });
const types = readFileSync('dist/client.d.ts', 'utf8');
if (types.includes('@vibeness/')) throw new Error('client.d.ts refers to a package that is not published');
