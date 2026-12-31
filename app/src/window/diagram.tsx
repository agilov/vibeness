/** Diagrams of Mermaid. It is large, and loaded with the first one. */
import type { Mermaid } from 'mermaid';
import { useEffect, useState, type ReactNode } from 'react';

/** A file of its own (`scripts/release.ts`): in pieces, it would be two hundred that a release has to list. */
const library = (import(new URL('./mermaid.js', import.meta.url).href) as Promise<{ default: Mermaid }>).then((m) => m.default);
library.catch(() => {});
let nth = 0;
/** It draws one at a time. */
let queue: Promise<unknown> = Promise.resolve();

/**
 * What a diagram says of its own looks is left out, and one that wants something from elsewhere is not drawn: its address could carry away what
 * the agent knows. The rest is drawn, and then shown as a picture, in which nothing runs and nothing is loaded.
 */
function harmless(text: string): string | null {
  const plain = text.replace(/^\s*---\n[\s\S]*?\n---[ \t]*\n/, '').replace(/%%\{[\s\S]*?\}%%/g, '');
  return /\b(?:img|icon)\s*:|url\s*\(|@import|<\s*(?:img|image|iframe|svg|style|link|object|embed|video|audio|script)|&#|\\u/i.test(plain) ? null : plain;
}

function lookNow() {
  const of = getComputedStyle(document.documentElement);
  const token = (name: string) => of.getPropertyValue(name).trim();
  return { back: token('--bg-canvas'), box: token('--bg-elevated'), line: token('--border-strong'), text: token('--text-primary'), quiet: token('--text-secondary'), accent: token('--accent') };
}

async function draw(text: string): Promise<string> {
  const mermaid = await library;
  const look = lookNow();
  mermaid.initialize({
    startOnLoad: false, securityLevel: 'strict', theme: 'base', maxTextSize: 30_000, suppressErrorRendering: true, fontFamily: 'system-ui, sans-serif',
    themeVariables: { background: look.back, primaryColor: look.box, primaryTextColor: look.text, primaryBorderColor: look.line, lineColor: look.quiet, textColor: look.text, secondaryColor: look.box, tertiaryColor: look.back, noteBkgColor: look.box, noteTextColor: look.text, noteBorderColor: look.line, fontSize: '14px' },
  });
  const { svg } = await mermaid.render(`diagram-${++nth}`, text);
  // As wide as it is, up to the room there is.
  const [, , , width, height] = /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(svg) ?? [];
  const sized = width && height ? svg.replace(/<svg ([^>]*)>/, (_, all: string) => `<svg ${all.replace(/(?<=^|\s)(?:width|height)="[^"]*"/g, '')} width="${width}" height="${height}">`) : svg;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(sized)}`;
}

/** `children`: the source, as long as nothing can be drawn. */
export default function Diagram({ text, children }: { text: string; children: ReactNode }) {
  const [drawn, setDrawn] = useState<string | null>(null);
  const [look, setLook] = useState(0);
  useEffect(() => {
    const changes = new MutationObserver(() => setLook((n) => n + 1));
    changes.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-mode', 'data-surface-light', 'data-surface-dark'] });
    return () => changes.disconnect();
  }, []);
  useEffect(() => {
    let late = false;
    // It is still being written: what was drawn of its beginning stays until there is more.
    const timer = setTimeout(() => {
      const plain = harmless(text);
      if (plain === null) return setDrawn(null);
      queue = queue.then(() => (late ? undefined : draw(plain).then((svg) => late || setDrawn(svg), () => {})));
    }, 250);
    return () => {
      late = true;
      clearTimeout(timer);
    };
  }, [text, look]);
  return drawn === null ? children : <div className="code-drawn"><img src={drawn} alt="Diagram" /></div>;
}
