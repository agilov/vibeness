/** In the page itself: a frame with the panel, and a way to pick elements. No React, no dependencies. */
const script = document.currentScript as HTMLScriptElement | null;
const src = script?.dataset.panel ?? '/__vibeness/panel';

const host = document.createElement('div');
host.id = 'vibeness-panel';
host.style.cssText = 'position:fixed;right:16px;bottom:16px;width:400px;height:560px;z-index:2147483647;border-radius:12px;overflow:hidden;box-shadow:0 14px 44px rgb(0 0 0 / 35%)';
const frame = document.createElement('iframe');
frame.src = src;
frame.title = 'Vibeness';
frame.style.cssText = 'width:100%;height:100%;border:0;background:#111114';
host.append(frame);
const show = () => document.body.append(host);
if (document.body) show();
else addEventListener('DOMContentLoaded', show);

function selectorOf(element: Element): string {
  if (element.id) return `#${CSS.escape(element.id)}`;
  const parent = element.parentElement;
  const tag = element.tagName.toLowerCase();
  if (!parent || parent === document.documentElement) return tag;
  const same = [...parent.children].filter((e) => e.tagName === element.tagName);
  return `${selectorOf(parent)} > ${tag}${same.length > 1 ? `:nth-of-type(${same.indexOf(element) + 1})` : ''}`;
}

addEventListener('message', ({ origin, source, data }) => {
  if (origin !== location.origin || source !== frame.contentWindow || !data?.vibeness?.pick) return;
  document.documentElement.style.cursor = 'crosshair';
  addEventListener(
    'click',
    (e) => {
      e.preventDefault();
      e.stopPropagation();
      document.documentElement.style.cursor = '';
      frame.contentWindow!.postMessage({ vibeness: { picked: { selector: selectorOf(e.target as Element), html: (e.target as Element).outerHTML.slice(0, 2_000) } } }, location.origin);
    },
    { capture: true, once: true },
  );
});
