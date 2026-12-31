/** Into the clipboard. A page that is not on this computer and has no certificate may only do it in the old way. */
export async function copyText(text: string): Promise<void> {
  try {
    return await navigator.clipboard.writeText(text);
  } catch {
    const before = document.activeElement;
    const field = Object.assign(document.createElement('textarea'), { value: text });
    field.style.cssText = 'position: fixed; opacity: 0';
    document.body.append(field);
    field.select();
    const done = document.execCommand('copy');
    field.remove();
    if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    if (!done) throw new Error('The clipboard cannot be used here');
  }
}
