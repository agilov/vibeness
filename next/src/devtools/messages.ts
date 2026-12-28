/**
 * What the panel and the script in the page say to each other, as `{ vibeness: <message> }`. Both are of the same origin, and
 * neither trusts the other with more than this. The script in the page has no key and no connection.
 */
export type Dock = 'float' | 'left' | 'right';

export interface ShellState {
  dock: Dock;
  /** Only the crystal is to be seen. */
  folded: boolean;
  /**
   * How far the buttons of the window reach over the header, from its edges in pixels. The feature `page` sets it on the root of
   * the panel, too: `--window-controls-inset-left` and `-right`, as in any window whose buttons are over the page.
   */
  clear?: { left: number; right: number };
}

export interface Picked {
  name: string;
  selector: string;
  html: string;
  /** Anything else that is worth telling the agent, in words: component, text, size, colours. */
  about?: string;
  /** Of the element itself first, then of the components around it. The core finds the lines. */
  stacks?: Array<{ name: string; stack: string }>;
  /** The same, where the framework knows the files by itself (Vue, Svelte). */
  files?: Array<{ name: string; file: string; line?: number }>;
}

/** From the panel. */
export type ToPage =
  | { shell: 'fold' | 'unfold' | 'hide' | 'toggle' | { dock: Dock } }
  /** The header was grabbed: from here on the page moves the frame, and it knows by itself where the pointer is. */
  | { drag: { x: number; y: number } }
  | { pick: boolean }
  /** What is to be seen at the crystal: an agent works, or waits for the user. */
  | { badge: 'works' | 'asks' | null }
  | { picture: 'page' | 'area' }
  /** A tool of the agent, to be done in this page. */
  | { run: { id: string; tool: string; args: Record<string, unknown> } }
  /** The panel is there and wants to know how things are. */
  | { hello: true };

/** From the page. */
export type ToPanel =
  | { shell: ShellState }
  | { picked: Picked[] }
  | { taken: { name: string; type: string; data: string } | { error: string } }
  | { ran: { id: string; result?: unknown; error?: string } }
  | { tab: { url: string; title: string; visible: boolean; /** When this page was loaded; another one after a reload. */ born?: number } }
  | { key: 'chat' | 'tools' };
