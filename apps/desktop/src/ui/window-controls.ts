/**
 * Where the window's own buttons are over the page, as the window measures them (window_controls.rs).
 *
 * On the root, for this app and for whatever else draws on the page, such as Web DevTools:
 * - `--window-controls-inset-left` / `--window-controls-inset-right`: how far from that edge of the page
 *   the buttons reach, along the top. Not set when no buttons are over the page on that side.
 * - `data-window-controls="left" | "right"`: on which side they are.
 */

interface WindowControls {
  left: number;
  top: number;
  width: number;
  height: number;
}

const LEFT = '--window-controls-inset-left';
const RIGHT = '--window-controls-inset-right';

function show(area: WindowControls | null): void {
  const root = document.documentElement;
  root.style.removeProperty(LEFT);
  root.style.removeProperty(RIGHT);
  delete root.dataset.windowControls;
  if (!area) return;
  if (area.left + area.width / 2 < window.innerWidth / 2) {
    root.style.setProperty(LEFT, `${area.left + area.width}px`);
    root.dataset.windowControls = 'left';
  } else {
    root.style.setProperty(RIGHT, `${window.innerWidth - area.left}px`);
    root.dataset.windowControls = 'right';
  }
}

/** In the desktop window only; a browser tab has no buttons over its page. */
export async function followWindowControls(): Promise<void> {
  if (!('__TAURI_INTERNALS__' in window)) return;
  const [{ invoke }, { listen }] = await Promise.all([
    import('@tauri-apps/api/core'),
    import('@tauri-apps/api/event'),
  ]);
  let last: WindowControls | null = null;
  await listen<WindowControls | null>('window-controls', (event) => show((last = event.payload)));
  show((last = await invoke<WindowControls | null>('window_controls')));
  // The right inset is counted from the page's width.
  window.addEventListener('resize', () => show(last));
}
