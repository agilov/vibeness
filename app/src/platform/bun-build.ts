import { existsSync, realpathSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import { ICONS, SHARED, Sources, TEXT, type Aliases, type Build, type Output } from './builder.ts';

export const bunBuild: Build = (folder, aliases) => build(folder, aliases, false);
/** With what React says only in development, and the way from every line back to where it was written. */
export const bunBuildForDev: Build = (folder, aliases) => build(folder, aliases, true);

async function build(folder: string, aliases: Aliases, isDev: boolean): Promise<Output> {
  const sources = new Sources(folder, aliases);
  const half = async (file: string, target: 'browser' | 'node') => {
    const entry = path.join(folder, file);
    if (!existsSync(entry)) return {};
    /** Packages that stay outside, each with its file. */
    const packages = new Map<string, string>();
    const built = await Bun.build({
      entrypoints: [entry],
      target,
      external: target === 'browser' ? SHARED.filter((name) => name !== ICONS) : [],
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
            if (target === 'browser') build.onResolve({ filter: /^lucide-react$/ }, ({ path: name, importer }) => (!aliases.project || sources.isOwn(importer) ? { path: name, external: true } : undefined));
            build.onResolve({ filter: /^@project\// }, ({ path: name }) => {
              const found = sources.inProject(name);
              return found ? { path: Bun.resolveSync(found, aliases.project!) } : undefined;
            });
            // A package of the project runs here as it does for the project: some bring files that cannot be put into another one.
            if (target === 'node' && aliases.project) {
              build.onResolve({ filter: /^[^./]/ }, ({ path: name, importer }) => {
                if (isBuiltin(name) || name.startsWith('bun:')) return undefined;
                let found: string;
                try {
                  found = Bun.resolveSync(name, path.dirname(importer));
                } catch {
                  return undefined;
                }
                const real = path.isAbsolute(found) ? realpathSync(found) : '';
                return /[\\/]node_modules[\\/]/.test(real) && !sources.isOwn(real) ? (packages.set(name, found), { path: name, external: true }) : undefined;
              });
            }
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
    let text = await js?.text();
    // Bun writes them as they were named, and that means nothing where the tool will lie.
    for (const [name, file] of packages) text = text?.replace(new RegExp(`(\\bfrom |\\bimport |\\b(?:import|require)\\()"${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`, 'g'), (_, before: string) => before + JSON.stringify(file));
    return { js: text, css: await css?.text() };
  };
  const [core, ui] = await Promise.all([half('core.ts', 'node'), half('ui.tsx', 'browser')]).catch((error) => {
    throw sources.failed(error);
  });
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
