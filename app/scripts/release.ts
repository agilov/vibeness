/**
 * Builds a release: `bun scripts/release.ts [--out <folder>] [--version <version>] [--dev]`. With `--dev`, React and the window know where
 * everything was written, as for `bun run dev`. Such a release is larger and slower, and is for nobody else.
 */
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { writeBuilt } from '../src/base/features.ts';
import { DOORS, REACT, SHARED, hashOf } from '../src/platform/builder.ts';
import { bunBuild, bunBuildForDev } from '../src/platform/bun-build.ts';
import { TALK } from '../src/hosts/link.ts';
import { OLDEST_BUN, PROTOCOL } from '../src/program/messages.ts';

const ROOT = path.join(import.meta.dir, '..');
/** Where frames in the window may lead: to pages of this computer. One that an agent has written may not go elsewhere and take along what it knows. */
const FRAMES = "frame-src 'self' http://localhost:* https://localhost:* http://*.localhost:* https://*.localhost:* http://127.0.0.1:* https://127.0.0.1:*";
let isDev = false;

async function bundle(options: Bun.BuildConfig): Promise<void> {
  const forWindow = isDev && options.target === 'browser';
  const built = await Bun.build({ define: { 'process.env.NODE_ENV': forWindow ? '"development"' : '"production"' }, throw: false, ...options, ...(forWindow && { minify: false, sourcemap: 'inline' }) });
  if (!built.success) throw new Error(built.logs.map(String).join('\n'));
}

/**
 * For development, every line knows the way back to its code, and the way has the folder of this very release in it. Without that, what has not
 * changed is the same as before, and stays as it is in the open window.
 */
const settled = (text: string): string =>
  text.replace(/^\/\/# debugId=.*$/gm, '').replace(/\.shared-\w+/g, '.shared').replace(/(sourceMappingURL=data:application\/json[^,]*;base64,)([A-Za-z0-9+/=]+)/g, (_, head: string, map: string) => {
    const { sources, debugId, ...rest } = JSON.parse(Buffer.from(map, 'base64').toString()) as { sources: string[]; debugId?: string };
    const short = sources.map((file) => (/(?:^|\/)((?:features|sdk|src|packages|node_modules)\/.+)$/.exec(file.replace(/^.*\/node_modules\//, 'node_modules/'))?.[1] ?? path.basename(file)));
    return head + Buffer.from(JSON.stringify({ ...rest, sources: short })).toString('base64');
  });

/** React as modules with names, which a browser can share between the window and all features. */
async function shared(out: string): Promise<Record<string, string>> {
  // Inside this folder, where node_modules can be found.
  mkdirSync(path.join(ROOT, 'dist'), { recursive: true });
  const from = mkdtempSync(path.join(ROOT, 'dist', '.shared-'));
  const entry = (name: string) => name.replaceAll('/', '-');
  process.env.NODE_ENV = isDev ? 'development' : 'production';
  for (const name of REACT) {
    if (name === 'react/jsx-dev-runtime' && !isDev) {
      // React has none in production. Whoever builds for development gets the usual one.
      writeFileSync(path.join(from, `${entry(name)}.ts`), `import { jsx, Fragment } from 'react/jsx-runtime';\nexport { Fragment };\nexport const jsxDEV = (type: any, props: any, key: any) => jsx(type, props, key);\n`);
      continue;
    }
    const names = Object.keys(await import(name)).filter((n) => n !== 'default' && /^\w+$/.test(n));
    writeFileSync(path.join(from, `${entry(name)}.ts`), `import * as all from '${name}';\nconst M: any = (all as any).default ?? all;\nexport default M;\nexport const { ${names.join(', ')} } = M;\n`);
  }
  await bundle({ entrypoints: REACT.map((n) => path.join(from, `${entry(n)}.ts`)), outdir: path.join(out, 'window', 'shared'), target: 'browser', splitting: true, minify: true });
  rmSync(from, { recursive: true });
  const ui = path.join(ROOT, '../packages/ui/src/index.ts');
  const icons = Bun.resolveSync('lucide-react', ROOT);
  await bundle({ entrypoints: [ui], outdir: path.join(out, 'window', 'shared'), naming: `${entry('@vibeness/ui')}.js`, target: 'browser', external: [...REACT, 'lucide-react'], minify: true });
  // Large things that few answers need are files of their own, which are loaded with the first of them.
  for (const [name, file] of [['@vibeness/markdown', 'markdown.tsx'], ['@vibeness/terminal', 'terminal.ts']] as const)
    await bundle({ entrypoints: [path.join(ROOT, 'src/window', file)], outdir: path.join(out, 'window', 'shared'), naming: { entry: `${entry(name)}.js`, chunk: 'more-[hash].js' }, splitting: true, target: 'browser', external: [...REACT, 'lucide-react'], minify: true });
  cpSync(path.join(path.dirname(Bun.resolveSync('pdfjs-dist/package.json', ROOT)), 'legacy/build/pdf.worker.min.mjs'), path.join(out, 'window', 'shared', 'pdf-worker.js'));
  await bundle({ entrypoints: [Bun.resolveSync('mermaid', ROOT)], outdir: path.join(out, 'window', 'shared'), naming: 'mermaid.js', target: 'browser', minify: true });
  await bundle({ entrypoints: [icons], outdir: path.join(out, 'window', 'shared'), naming: 'lucide-react.js', target: 'browser', external: REACT, minify: true });
  return Object.fromEntries(SHARED.map((n) => [n, `/assets/shared/${entry(n)}.js`]));
}

export async function buildRelease(out: string, version: string, forDev = false): Promise<string> {
  isDev = forDev;
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const src = path.join(ROOT, 'src');
  const imports = await shared(out);
  await bundle({ entrypoints: [path.join(src, 'program/core-main.ts')], outdir: path.join(out, 'core'), naming: 'main.js', target: 'bun' });
  // For servers (apps/site/public/install.sh). The program of the desktop is compiled.
  await bundle({ entrypoints: [path.join(src, 'program/main.ts')], outdir: path.join(out, 'server'), naming: 'program.js', target: 'bun', minify: true });
  // For the account of the user at Cloudflare (`hosts/cloudflare.ts`).
  await bundle({ entrypoints: [path.join(src, 'relay/worker.ts')], outdir: path.join(out, 'relay'), naming: 'worker.js', target: 'browser', format: 'esm' });
  // Through a link, too.
  writeFileSync(path.join(out, 'server', 'vibeness'), `#!/bin/sh\nhere=$(dirname "$(readlink -f "$0")")\nexec "$here/bun" "$here/program.js" "$@"\n`);
  await bundle({ entrypoints: [path.join(src, 'window/main.tsx')], outdir: path.join(out, 'window'), naming: 'main.js', target: 'browser', external: SHARED });
  await bundle({ entrypoints: [path.join(src, 'window/window.css')], outdir: path.join(out, 'window'), naming: 'window.css' });
  // As a function: what a plain script declares would be in the way of the scripts of the page.
  await bundle({ entrypoints: [path.join(src, 'devtools/inject.ts')], outdir: path.join(out, 'window'), naming: 'inject.js', target: 'browser', format: 'iife' });
  await bundle({ entrypoints: [path.join(src, 'devtools/page/dock.ts')], outdir: path.join(out, 'window'), naming: 'dock.js', target: 'browser' });
  await bundle({ entrypoints: [path.join(src, 'devtools/ask.ts')], outdir: path.join(out, 'window'), naming: 'ask.js', target: 'browser' });
  for (const name of ['vite', 'cli']) await bundle({ entrypoints: [path.join(src, `devtools/${name}.ts`)], outdir: path.join(out, 'devtools'), naming: `${name}.js`, target: 'node', external: ['vite'] });
  cpSync(path.join(src, 'devtools/logo.svg'), path.join(out, 'window', 'logo.svg'));
  // What features are built against. One file each, so a copy of a feature needs no node_modules.
  const sdk: Record<string, string> = { core: 'core.ts', window: 'window.tsx', preview: 'preview.ts', internal: 'internal.ts', 'window-internal': 'window-internal.tsx' };
  for (const name of Object.values(DOORS))
    await bundle({ entrypoints: [path.join(src, 'sdk', sdk[name]!)], outdir: path.join(out, 'sdk'), naming: `${name}.js`, target: name === 'core' || name === 'internal' ? 'node' : 'browser', external: SHARED });

  if (isDev)
    for (const name of [...new Bun.Glob('{window,sdk}/**/*.js').scanSync(out)]) writeFileSync(path.join(out, name), settled(readFileSync(path.join(out, name), 'utf8')));
  const files = [...new Bun.Glob('**/*').scanSync(path.join(out, 'window'))].sort();
  const windowHash = hashOf(...files.flatMap((name) => [name, readFileSync(path.join(out, 'window', name), 'utf8')]));
  const page = (map: Record<string, string>) =>
    `<!doctype html><html lang="en" data-theme="vibeness" data-mode="dark" data-window="${windowHash}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${FRAMES}"><title>Vibeness</title>\n<script type="importmap">${JSON.stringify({ imports: map })}</script>\n<link rel="stylesheet" href="/assets/window.css"></head><body><div id="root"></div><script type="module" src="/assets/main.js"></script></body></html>`;
  writeFileSync(path.join(out, 'window', 'index.html'), page(imports));

  cpSync(path.join(ROOT, 'features'), path.join(out, 'features'), { recursive: true });
  cpSync(path.join(ROOT, 'products.json'), path.join(out, 'products.json'));
  const products = JSON.parse(readFileSync(path.join(ROOT, 'products.json'), 'utf8')) as Record<string, string[]>;
  const feature = (id: string) => path.join(out, 'features', id);
  // Bun names the files in comments, by the way from here to there. The same code has to be the same release, wherever it is built.
  const here = [out, realpathSync(out)].map((folder) => `${path.relative(process.cwd(), folder)}${path.sep}`);
  const anywhere = (text?: string) => here.reduce((all, way) => all?.replaceAll(way, ''), text && settled(text));
  for (const id of new Set(Object.values(products).flat())) {
    const built = await (isDev ? bunBuildForDev : bunBuild)(feature(id), {
      sdk: path.join(out, 'sdk'),
      feature: () => null,
    });
    writeBuilt(path.join(out, 'built'), { ...built, core: anywhere(built.core), ui: anywhere(built.ui), css: anywhere(built.css) }, readFileSync(path.join(feature(id), 'feature.json'), 'utf8'), id);
  }
  writeFileSync(path.join(out, 'release.json'), JSON.stringify({ version, protocol: PROTOCOL, bun: OLDEST_BUN, talk: TALK }));
  return out;
}

if (import.meta.main) {
  const option = (name: string) => process.argv[process.argv.indexOf(`--${name}`) + 1];
  const has = (name: string) => process.argv.includes(`--${name}`);
  const version = has('version') ? option('version')! : '0.0.1';
  const out = path.resolve(has('out') ? option('out')! : path.join(ROOT, 'dist', version));
  const start = performance.now();
  await buildRelease(out, version, has('dev'));
  console.log(`${out} (${Math.round(performance.now() - start)} ms)`);
}
