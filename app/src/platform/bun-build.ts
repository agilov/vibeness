import { existsSync } from 'node:fs';
import path from 'node:path';
import { SHARED, Sources, TEXT, type Aliases, type Build, type Output } from './builder.ts';

export const bunBuild: Build = (folder, aliases) => build(folder, aliases, false);
/** With what React says only in development, and the way from every line back to where it was written. */
export const bunBuildForDev: Build = (folder, aliases) => build(folder, aliases, true);

async function build(folder: string, aliases: Aliases, isDev: boolean): Promise<Output> {
  const sources = new Sources(folder, aliases);
  const half = async (file: string, target: 'browser' | 'node') => {
    const entry = path.join(folder, file);
    if (!existsSync(entry)) return {};
    const built = await Bun.build({
      entrypoints: [entry],
      target,
      external: target === 'browser' ? SHARED : [],
      define: { 'process.env.NODE_ENV': isDev ? '"development"' : '"production"' },
      sourcemap: isDev && target === 'browser' ? 'inline' : 'none',
      throw: false,
      plugins: [
        {
          name: 'vibeness',
          setup: (build) => {
            build.onResolve({ filter: /^(@vibeness\/(sdk|terminal)|@features\/)/ }, ({ path: name }) => {
              const found = sources.resolve(name);
              return found ? { path: found } : undefined;
            });
            build.onLoad({ filter: /.*/ }, ({ path: file, loader }) => {
              const contents = sources.read(file);
              if (!TEXT.test(file)) return undefined;
              const kind = /\.[cm]?([jt]sx?)$/.exec(file)?.[1] as 'js' | 'jsx' | 'ts' | 'tsx' | undefined;
              if (kind) refuseMacros(contents, kind);
              return { contents, loader };
            });
          },
        },
      ],
    });
    if (!built.success) throw new Error(built.logs.map(describe).join('\n'));
    const js = built.outputs.find((o) => o.kind === 'entry-point');
    const css = built.outputs.find((o) => o.path.endsWith('.css'));
    return { js: await js?.text(), css: await css?.text() };
  };
  const [core, ui] = await Promise.all([half('core.ts', 'node'), half('ui.tsx', 'browser')]);
  return { core: core.js, ui: ui.js, css: ui.css, sources: sources.files, doors: [...sources.doors].sort() };
}

/** Macros run while it is being built, and that is before the user has approved anything. Bun can refuse them only here. */
function refuseMacros(text: string, loader: 'js' | 'jsx' | 'ts' | 'tsx'): void {
  try {
    new Bun.Transpiler({ loader, macro: false as never }).transformSync(text);
  } catch (error) {
    // Other mistakes are told better by the build.
    if (String(error).includes('Macros are disabled') || (error as AggregateError).errors?.some((e) => String(e).includes('Macros are disabled'))) throw new Error('Macros are not allowed in features');
  }
}

function describe(log: BuildMessage | ResolveMessage): string {
  const at = log.position;
  return `${log.message}${at ? ` (${path.basename(at.file)}:${at.line})` : ''}`;
}
