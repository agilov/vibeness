import { existsSync } from 'node:fs';
import path from 'node:path';
import { resolveAlias, SHARED, type Build } from './builder.ts';

export const bunBuild: Build = async (folder, aliases) => {
  const half = async (file: string, target: 'browser' | 'node') => {
    const entry = path.join(folder, file);
    if (!existsSync(entry)) return {};
    const built = await Bun.build({
      entrypoints: [entry],
      target,
      external: target === 'browser' ? SHARED : [],
      define: { 'process.env.NODE_ENV': '"production"' },
      throw: false,
      plugins: [
        {
          name: 'vibeness',
          setup: (build) => {
            build.onResolve({ filter: /^(@vibeness\/sdk|@features\/)/ }, ({ path: name }) => {
              const found = resolveAlias(name, aliases);
              return found ? { path: found } : undefined;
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
  return { core: core.js, ui: ui.js, css: ui.css };
};

function describe(log: BuildMessage | ResolveMessage): string {
  const at = log.position;
  return `${log.message}${at ? ` (${path.basename(at.file)}:${at.line})` : ''}`;
}
