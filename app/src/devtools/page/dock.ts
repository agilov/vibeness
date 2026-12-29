/** For Vite DevTools: what its button for Vibeness does. It imports this in the page and calls it. */
export default function toggle(context?: { docks?: { switchEntry?(entry: null): unknown } }): void {
  window.dispatchEvent(new Event('vibeness:toggle'));
  // It is a button and not a view of the dock, so nothing stays chosen.
  setTimeout(() => void context?.docks?.switchEntry?.(null));
}
