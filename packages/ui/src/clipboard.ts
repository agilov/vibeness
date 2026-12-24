/**
 * Copies a text that is not known yet. Safari allows copying only right after a click, so the promise itself
 * goes to the clipboard. Fails with the error of the promise.
 */
export async function copyWhenReady(text: Promise<string>): Promise<void> {
  if (typeof ClipboardItem === 'undefined') return navigator.clipboard.writeText(await text);
  const blob = text.then((t) => new Blob([t], { type: 'text/plain' }));
  const written = navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
  written.catch(() => {});
  await text;
  await written;
}
