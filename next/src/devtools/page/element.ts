import type { Picked } from '../messages.ts';
import { toolsIn } from './layer.ts';

export const oneLine = (text: string, most: number): string => text.replace(/\s+/g, ' ').trim().slice(0, most);
export const textOf = (element: Element, most: number): string => oneLine((element as HTMLElement).innerText ?? element.textContent ?? '', most);

/** Between the element with a shadow root and what is in it. Browsers have no selector for that; our tools understand it. */
export const INTO = ' >>> ';
/** Also in the open shadow roots of the page. */
export function* everywhere<E extends Element = HTMLElement>(root: ParentNode, selector: string): Generator<E> {
  yield* root.querySelectorAll<E>(selector);
  for (const { shadowRoot } of root.querySelectorAll('*')) if (shadowRoot) yield* everywhere<E>(shadowRoot, selector);
}

/** Short, and yet only this one: an id, or up to five steps with what tells them from their neighbours. */
export function selectorOf(element: Element): string {
  const root = element.getRootNode();
  const before = root instanceof ShadowRoot ? `${selectorOf(root.host)}${INTO}` : '';
  const steps: string[] = [];
  for (let at: Element | null = element; at && steps.length < 5; at = at.parentElement) {
    if (at.id) {
      steps.unshift(`#${CSS.escape(at.id)}`);
      break;
    }
    const { tagName } = at;
    const classes = [...at.classList].slice(0, 2).map((name) => `.${CSS.escape(name)}`).join('');
    const same = [...(at.parentNode?.children ?? [])].filter((e) => e.tagName === tagName);
    steps.unshift(`${tagName.toLowerCase()}${classes}${same.length > 1 ? `:nth-of-type(${same.indexOf(at) + 1})` : ''}`);
  }
  return before + steps.join(' > ');
}

/** What React keeps at an element in development. */
interface Fiber {
  type: unknown;
  return: Fiber | null;
  _debugOwner?: Fiber | null;
  _debugStack?: { stack?: unknown } | string | null;
}
const fiberOf = (element: Element): Fiber | null => {
  const key = Object.keys(element).find((k) => k.startsWith('__reactFiber$'));
  return key ? (element as unknown as Record<string, Fiber>)[key]! : null;
};
const nameOf = (type: any): string | undefined => {
  if (typeof type === 'function') return type.displayName || type.name || undefined;
  // `forwardRef` and `memo`.
  return type && typeof type === 'object' ? type.displayName || nameOf(type.render ?? type.type) : undefined;
};

/** What Vue keeps at an element in development. It knows the file of a component, and no line. */
interface VueInstance {
  type: { name?: string; __name?: string; __file?: string };
  parent: VueInstance | null;
}
const vueOf = (element: Element): VueInstance | null => {
  for (let at: Element | null = element; at; at = at.parentElement) if ('__vueParentComponent' in at) return at.__vueParentComponent as VueInstance;
  return null;
};
const vueName = ({ type }: VueInstance): string => type.name ?? type.__name ?? type.__file?.split(/[\\/]/).at(-1)?.replace(/\.\w+$/, '') ?? '';

/** Svelte says at each element where it was written, and at a component where it was used. */
interface SvelteMeta {
  loc?: { file: string; line: number };
  parent?: (SvelteMeta & { type?: string; file?: string; line?: number; componentTag?: string }) | null;
}

/** Where the element was written and its components are used, if the framework says it by itself. */
export function filesOf(element: Element): Picked['files'] {
  const files: NonNullable<Picked['files']> = [];
  let inner = '';
  for (let at = vueOf(element); at && files.length < 6; at = at.parent) {
    // Some come from a package, such as those of the router.
    if (at.type.__file && !at.type.__file.includes('/node_modules/')) files.push({ name: files.length > 0 ? inner : '', file: at.type.__file });
    inner = vueName(at);
  }
  const { loc, parent } = (element as { __svelte_meta?: SvelteMeta }).__svelte_meta ?? {};
  if (loc) files.push({ name: '', file: loc.file, line: loc.line });
  for (let at = parent; at && files.length < 6; at = at.parent) if (at.type === 'component' && at.file) files.push({ name: at.componentTag ?? '', file: at.file, line: at.line });
  return files.length > 0 ? files : undefined;
}

export function componentOf(element: Element): string | undefined {
  for (let fiber = fiberOf(element); fiber; fiber = fiber.return) {
    const name = nameOf(fiber.type);
    if (name) return name;
  }
  const vue = vueOf(element);
  if (vue) return vueName(vue) || undefined;
  // Of Svelte, only the file is known, which is named after it.
  return (element as { __svelte_meta?: SvelteMeta }).__svelte_meta?.loc?.file.split('/').at(-1)?.replace(/\.svelte$/, '');
}

/** Where the element and the components around it were written, as stacks: only the dev server can read them. */
export function stacksOf(element: Element): Picked['stacks'] {
  let at: Element | null = element;
  for (let i = 0; i < 6 && at && !fiberOf(at); i++) at = at.parentElement;
  const stacks: NonNullable<Picked['stacks']> = [];
  for (let fiber = at && fiberOf(at); fiber && stacks.length < 6; fiber = fiber._debugOwner ?? null) {
    const made = fiber._debugStack;
    const stack = typeof made === 'object' ? made?.stack : made;
    if (typeof stack === 'string') stacks.push({ name: stacks.length > 0 ? (nameOf(fiber.type) ?? '') : '', stack: stack.slice(0, 3_000) });
  }
  return stacks.length > 0 ? stacks : undefined;
}

export function htmlOf(element: Element, most: number): string {
  const copy = element.cloneNode(true) as Element;
  for (const tool of toolsIn(copy)) tool.remove();
  return oneLine(copy.outerHTML, most);
}

const STYLES = ['display', 'position', 'color', 'background-color', 'font-family', 'font-size', 'font-weight', 'line-height', 'padding', 'margin', 'border', 'border-radius', 'gap'];
/** As good as not said. */
const NOTHING = /^(none|normal|static|0px|0px none .*|rgba\(0, 0, 0, 0\))$/;

function aboutOf(element: Element): string {
  const { width, height, left, top } = element.getBoundingClientRect();
  const component = componentOf(element);
  const attributes = [...element.attributes].filter((a) => !['class', 'id', 'style'].includes(a.name)).slice(0, 12).map((a) => [a.name, a.value.slice(0, 120)]);
  const text = textOf(element, 280);
  const computed = getComputedStyle(element);
  const styles = STYLES.map((name) => [name, computed.getPropertyValue(name)]).filter(([, value]) => value && !NOTHING.test(value));
  return [
    component && `Component: <${component}>`,
    `Tag: <${element.tagName.toLowerCase()}>${element.id && ` #${element.id}`}${[...element.classList].map((name) => ` .${name}`).join('')}`,
    `Box: ${Math.round(width)}x${Math.round(height)} at (${Math.round(left)}, ${Math.round(top)})`,
    `Page: ${location.href}`,
    attributes.length > 0 && `Attributes: ${JSON.stringify(Object.fromEntries(attributes))}`,
    text && `Text: ${JSON.stringify(text)}`,
    `Styles: ${styles.map(([name, value]) => `${name}: ${value}`).join('; ')}`,
  ].filter(Boolean).join('\n');
}

export const describe = (element: Element): Picked => ({
  name: componentOf(element) ?? element.tagName.toLowerCase(),
  selector: selectorOf(element),
  html: htmlOf(element, 800),
  about: aboutOf(element),
  stacks: stacksOf(element),
  files: filesOf(element),
});
