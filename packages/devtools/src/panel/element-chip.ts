import type { ElementContext } from '../core/types';

/** Where the element is in the code, e.g. `/work/src/App.tsx:12`. */
export function sourceOf({ sources }: ElementContext): string | undefined {
  const own = sources?.[0];
  return own && `${own.file}${own.line ? `:${own.line}` : ''}`;
}

/**
 * What a chip of a picked element says: the component (or the tag) and, quieter, where it is.
 * The file is left out when it is named after the component: `CustomizePage :128`, but
 * `Button Toolbar.tsx:12`.
 */
export function elementChipParts(ctx: ElementContext): { name: string; where: string | null } {
  const name = ctx.reactComponent ?? ctx.tagName.toLowerCase();
  const own = ctx.sources?.[0];
  if (!own) return { name, where: ctx.reactComponent ? null : ctx.selector || null };
  const file = own.file.split('/').pop() ?? own.file;
  const line = own.line ? `:${own.line}` : '';
  const stem = file.replace(/\.[^.]+$/, '');
  return { name, where: stem === name ? line || null : `${file}${line}` };
}
