/**
 * Builds what is published as `@vibeness/devtools`: `bun run devtools [--version <version>] [--out <folder>]`.
 * Nothing is published here.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DOORS } from '../src/platform/builder.ts';
import { buildRelease } from './release.ts';

const ROOT = path.join(import.meta.dir, '..');
const FROM = path.join(ROOT, 'src/devtools/package');
/** What tools may import, with the file that has its types. What only the features of Vibeness need is not in the package. */
const OPEN = { '@vibeness/sdk': 'core.ts', '@vibeness/sdk/window': 'window.tsx', '@vibeness/sdk/window/preview': 'preview.ts' };
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

export async function buildPackage(out: string, version: string): Promise<string> {
  mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
  const work = mkdtempSync(path.join(ROOT, 'dist', '.package-'));
  try {
    const release = await buildRelease(path.join(work, 'release'), version);
    rmSync(out, { recursive: true, force: true });
    const dist = path.join(out, 'dist');
    mkdirSync(dist, { recursive: true });
    for (const name of ['release.json', 'window', 'sdk', 'devtools']) cpSync(path.join(release, name), path.join(dist, name), { recursive: true });
    const { panel } = JSON.parse(readFileSync(path.join(release, 'products.json'), 'utf8')) as { panel: string[] };
    writeFileSync(path.join(dist, 'products.json'), json({ panel }));
    for (const id of panel) cpSync(path.join(release, 'built', id), path.join(dist, 'built', id), { recursive: true });
    for (const name of Object.keys(DOORS)) if (!(name in OPEN)) rmSync(path.join(dist, 'sdk', `${DOORS[name]}.js`));
    for (const id of panel) cpSync(path.join(release, 'features', id, 'feature.json'), path.join(dist, 'features', id, 'feature.json'));
    await writeTypes(work, path.join(dist, 'types'));
    for (const name of ['README.md', 'LICENSE']) cpSync(path.join(FROM, name), path.join(out, name));
    writeFileSync(path.join(out, 'package.json'), json(manifest(version)));
    writeFileSync(path.join(out, 'tsconfig.json'), json({
      compilerOptions: {
        target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler', lib: ['ES2023', 'DOM', 'DOM.Iterable'], jsx: 'react-jsx', strict: true, noEmit: true, skipLibCheck: true, allowImportingTsExtensions: true,
        paths: {
          ...Object.fromEntries(Object.entries(OPEN).map(([name, file]) => [name, [`./dist/types/app/src/sdk/${file.replace(/\.tsx?$/, '.d.ts')}`]])),
          '@vibeness/ui': ['./dist/types/ui.d.ts'],
          'lucide-react': ['./dist/types/icons.d.ts'],
          // Code of the project. This file lies in `node_modules/@vibeness/devtools` of it.
          '@project/*': ['../../../*'],
        },
      },
    }));
    return out;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const manifest = (version: string) => ({
  name: '@vibeness/devtools',
  version,
  description: 'Vibeness Web DevTools: a chat with your own coding agent on the page you are developing, and tools that it makes for you.',
  license: 'MIT',
  type: 'module',
  homepage: 'https://github.com/agilov/vibeness#readme',
  repository: { type: 'git', url: 'git+https://github.com/agilov/vibeness.git' },
  bugs: { url: 'https://github.com/agilov/vibeness/issues' },
  keywords: ['vite', 'vite-plugin', 'devtools', 'dev-tools', 'ai', 'agent', 'acp', 'mcp', 'claude-code', 'codex'],
  bin: { 'vibeness-devtools': 'dist/devtools/cli.js' },
  exports: {
    '.': { types: './dist/types/app/src/devtools/vite.d.ts', import: './dist/devtools/vite.js' },
    './tsconfig.json': './tsconfig.json',
    './package.json': './package.json',
  },
  files: ['dist', 'tsconfig.json'],
  engines: { node: '>=20.19' },
  // Tools are built with it. A project with Vite has it already; the proxy may be in front of something else.
  dependencies: { vite: '>=6' },
  publishConfig: { access: 'public' },
});

async function writeTypes(work: string, out: string): Promise<void> {
  const at = path.join(work, 'tsconfig.json');
  const own = JSON.parse(readFileSync(path.join(ROOT, 'tsconfig.json'), 'utf8')) as { compilerOptions: { paths: Record<string, string[]> } };
  writeFileSync(at, json({
    extends: path.join(ROOT, 'tsconfig.json'),
    compilerOptions: {
      noEmit: false, declaration: true, emitDeclarationOnly: true, rootDir: path.join(ROOT, '..'), outDir: out,
      paths: Object.fromEntries(Object.entries(own.compilerOptions.paths).map(([name, to]) => [name, to.map((t) => path.join(ROOT, t))])),
    },
    include: [],
    files: ['src/devtools/vite.ts', ...Object.values(OPEN).map((file) => `src/sdk/${file}`)].map((file) => path.join(ROOT, file)),
  }));
  const child = Bun.spawn([process.execPath, 'x', 'tsc', '-p', at], { cwd: ROOT, stdout: 'pipe', stderr: 'pipe' });
  const said = await new Response(child.stdout).text();
  if ((await child.exited) !== 0) throw new Error(said);
  // There are no `.ts` files where these go.
  for (const name of new Bun.Glob('**/*.d.ts').scanSync(out)) {
    const file = path.join(out, name);
    writeFileSync(file, readFileSync(file, 'utf8').replace(/((?:from |import\()(['"])\.{1,2}\/[^'"]+)\.tsx?\2/g, '$1.js$2'));
  }
  cpSync(path.join(FROM, 'ui.d.ts'), path.join(out, 'ui.d.ts'));
  const icons = Object.keys(await import('lucide-react')).filter((name) => /^[A-Z]\w*$/.test(name));
  writeFileSync(path.join(out, 'icons.d.ts'), `import type { ReactElement, SVGProps } from 'react';\ntype Icon = (props: SVGProps<SVGSVGElement> & { size?: number | string }) => ReactElement;\nexport declare const ${icons.map((name) => `${name}: Icon`).join(', ')};\n`);
}

if (import.meta.main) {
  const option = (name: string) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : undefined);
  const out = path.resolve(option('out') ?? path.join(ROOT, 'dist/devtools-package'));
  console.log(await buildPackage(out, option('version') ?? '0.3.0'));
}
