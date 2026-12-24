import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Earlier versions could write into sessions open in Claude Code, through a hook in its settings. This takes
 * that hook out again, once, and leaves everything else in the settings as it is.
 */
export function removeLiveHook(vibenessHome: string, configDirs: string[]): void {
  const dir = path.join(vibenessHome, 'live');
  const done = path.join(dir, 'removed');
  const script = path.join(dir, 'claude-hook.sh');
  if (!existsSync(script) || existsSync(done)) return;

  // Sessions that are open now have read their settings already and call it until they are closed.
  writeFileSync(script, '#!/bin/bash\nexit 0\n', { mode: 0o700 });
  const results = [...new Set(configDirs)].map((configDir) => clean(path.join(configDir, 'settings.json'), script));
  // With settings that cannot be read, try again at the next start.
  if (results.every(Boolean)) {
    mkdirSync(dir, { recursive: true });
    writeFileSync(done, '');
  }
}

type Settings = { hooks?: Record<string, unknown> } & Record<string, unknown>;

/** Returns false if the file could not be read or written. */
function clean(link: string, script: string): boolean {
  if (!existsSync(link)) return true;
  try {
    // The file may be a link into somebody's dotfiles.
    const file = realpathSync(link);
    const settings = JSON.parse(readFileSync(file, 'utf8')) as Settings;
    if (!settings?.hooks || typeof settings.hooks !== 'object') return true;

    const command = `exec /bin/bash '${script.replaceAll("'", `'\\''`)}'`;
    const isOurs = (hook: unknown) => (hook as { command?: unknown } | null)?.command === command;
    let found = false;
    const hooks: Record<string, unknown> = {};
    for (const [event, entries] of Object.entries(settings.hooks)) {
      if (!Array.isArray(entries)) {
        hooks[event] = entries;
        continue;
      }
      const kept = entries.flatMap((entry: { hooks?: unknown } | null) => {
        if (!Array.isArray(entry?.hooks) || !entry.hooks.some(isOurs)) return [entry];
        found = true;
        const others = entry.hooks.filter((hook) => !isOurs(hook));
        return others.length > 0 ? [{ ...entry, hooks: others }] : [];
      });
      if (kept.length > 0 || entries.length === 0) hooks[event] = kept;
    }
    if (!found) return true;

    const next: Settings = { ...settings, hooks };
    if (Object.keys(hooks).length === 0) delete next.hooks;
    const tmp = `${file}.vibeness.tmp`;
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { mode: statSync(file).mode });
    renameSync(tmp, file);
    return true;
  } catch {
    return false;
  }
}
