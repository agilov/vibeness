import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { EMPTY_LAYOUT, readLayout, type SidebarLayout } from './sidebar.ts';

/** Keeps the order of the sidebar, one file per profile. Losing it costs the order, never a chat. */
export class SidebarStore {
  constructor(private readonly home: string) {}

  private file(profileId: string): string {
    return path.join(this.home, 'sidebar', `${profileId}.json`);
  }

  get(profileId: string): SidebarLayout {
    try {
      return readLayout(JSON.parse(readFileSync(this.file(profileId), 'utf8')));
    } catch {
      return EMPTY_LAYOUT;
    }
  }

  save(profileId: string, layout: SidebarLayout): void {
    const file = this.file(profileId);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(`${file}.tmp`, JSON.stringify(layout));
    renameSync(`${file}.tmp`, file);
  }
}
