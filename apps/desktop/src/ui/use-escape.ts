import { useEffect } from 'react';

const LAYERS = ':popover-open, dialog[open], [role="dialog"], [role="menu"], [role="listbox"]';

const typedInto = (element: Element | null): element is HTMLInputElement | HTMLTextAreaElement =>
  (element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLInputElement && !/^(checkbox|radio|range|button)$/.test(element.type))) &&
  element.value !== '';

/** Escape leaves the screen, but first closes what is open on it, and leaves a field with text in it. */
export function useEscape(active: boolean, onLeave: () => void): void {
  useEffect(() => {
    if (!active) return;
    // Asked before anybody handles the key: afterwards the layer it was meant for is gone.
    let layerOpen = false;
    const before = (event: KeyboardEvent) => {
      if (event.key === 'Escape') layerOpen = document.querySelector(LAYERS) !== null;
    };
    const after = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat || layerOpen) return;
      event.preventDefault();
      if (typedInto(document.activeElement)) document.activeElement.blur();
      else onLeave();
    };
    window.addEventListener('keydown', before, true);
    window.addEventListener('keydown', after);
    return () => {
      window.removeEventListener('keydown', before, true);
      window.removeEventListener('keydown', after);
    };
  }, [active, onLeave]);
}
