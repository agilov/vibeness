/**
 * Shows a small square of the colour next to every colour in a Markdown answer. A plugin for remark, without
 * a dependency on it. The square is `.color-swatch` in `primitives.css`.
 */

const HEX = '#(?:[0-9a-f]{8}|[0-9a-f]{6})\\b';
const COLOR_FN = '(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\\([\\w\\s.,%/+-]+\\)';
const GRADIENT = /^(?:repeating-)?(?:linear|radial|conic)-gradient\((.*)\)$/i;
/** In running text only what cannot be anything else. */
const IN_TEXT = new RegExp(`(?<![\\w#/&-])(?:${HEX}|${COLOR_FN})`, 'gi');
const COLOR = new RegExp(`^(?:#[0-9a-f]{3,4}|${HEX}|${COLOR_FN})$`, 'i');
/** `color: #9f1d35;` or `--accent: #9f1d35` */
const DECLARATION = /^(?:--)?[a-z][\w-]*\s*:\s*(.+?);?$/i;

function isColor(text: string): boolean {
  if (!COLOR.test(text)) return false;
  // `#123` is an issue, `#333` is a grey.
  if (/^#\d{3,4}$/.test(text) && !/^#(\d)\1+$/.test(text)) return false;
  return typeof CSS === 'undefined' || CSS.supports('color', text);
}

/** Arguments of a function, not split inside of inner ones. */
function argumentsOf(text: string): string[] {
  const parts = [''];
  let depth = 0;
  for (const char of text) {
    if (char === '(') depth++;
    if (char === ')') depth--;
    if (char === ',' && depth === 0) parts.push('');
    else parts[parts.length - 1] += char;
  }
  return parts.map((part) => part.trim());
}

/** The value for `background-image` that shows the colour, or null if the text is not one. */
export function swatchOf(code: string): string | null {
  const text = code.trim();
  if (text.length > 300) return null;
  const value = DECLARATION.exec(text)?.[1] ?? text;
  if (isColor(value)) return `linear-gradient(${value}, ${value})`;

  const pair = /^light-dark\((.*)\)$/i.exec(value);
  if (pair) {
    const [light, dark, ...rest] = argumentsOf(pair[1]);
    if (rest.length > 0 || !isColor(light) || !dark || !isColor(dark)) return null;
    return `linear-gradient(90deg, ${light} 50%, ${dark} 50%)`;
  }
  // Only plain characters: nothing that could load a file or end the declaration.
  if (GRADIENT.test(value) && /^[\w\s#.,%()/+-]+$/.test(value) && !/\b(?:url|var|image|attr)\(/i.test(value)) {
    return typeof CSS === 'undefined' || CSS.supports('background-image', value) ? value : null;
  }
  return null;
}

interface MarkdownNode {
  type: string;
  value?: string;
  children?: MarkdownNode[];
  data?: { hName: string; hProperties: Record<string, unknown> };
}

function withSwatch(node: MarkdownNode, text: string, image: string): MarkdownNode {
  const swatch: MarkdownNode = {
    type: 'colorSwatch',
    children: [],
    data: { hName: 'span', hProperties: { className: ['color-swatch'], ariaHidden: 'true', style: `--swatch: ${image}` } },
  };
  // A short colour and its square stay on one line.
  const className = text.length <= 32 ? ['color-note', 'color-note-short'] : ['color-note'];
  return { type: 'colorNote', children: [node, swatch], data: { hName: 'span', hProperties: { className } } };
}

function splitText(node: MarkdownNode): MarkdownNode[] {
  const text = node.value ?? '';
  const out: MarkdownNode[] = [];
  let end = 0;
  for (const match of text.matchAll(IN_TEXT)) {
    const image = swatchOf(match[0]);
    if (!image) continue;
    if (match.index > end) out.push({ type: 'text', value: text.slice(end, match.index) });
    out.push(withSwatch({ type: 'text', value: match[0] }, match[0], image));
    end = match.index + match[0].length;
  }
  if (out.length === 0) return [node];
  if (end < text.length) out.push({ type: 'text', value: text.slice(end) });
  return out;
}

export function remarkColors() {
  const walk = (node: MarkdownNode): void => {
    node.children = node.children?.flatMap((child) => {
      if (child.type === 'text') return splitText(child);
      if (child.type === 'inlineCode') {
        const image = swatchOf(child.value ?? '');
        return [image ? withSwatch(child, child.value!, image) : child];
      }
      walk(child);
      return [child];
    });
  };
  // Typed loosely: the types of remark are not here.
  return (tree: unknown): void => walk(tree as MarkdownNode);
}
