/**
 * What the panel and the script in the page say to each other, as `{ vibeness: <message> }`. Both are of the same origin, and
 * neither trusts the other with more than this. The script in the page has no key and no connection.
 */
export type Dock = 'float' | 'left' | 'right';

export interface ShellState {
  dock: Dock;
  /** Only the crystal is to be seen. */
  folded: boolean;
  /** Pixels that the buttons of the window take from the ends of the header, where the page fills the whole window. */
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
}

/** From the panel. */
export type ToPage =
  | { shell: 'fold' | 'unfold' | 'hide' | { dock: Dock } }
  /** The header was grabbed: from here on the page moves the frame. In pixels of the screen. */
  | { drag: { x: number; y: number } }
  | { pick: boolean }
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
  | { tab: { url: string; title: string; visible: boolean } }
  | { key: 'chat' | 'tools' };
