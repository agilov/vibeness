/** The pages of a PDF, one below the other, as wide as there is room. It is loaded when the first one is looked at. */
import { useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';

GlobalWorkerOptions.workerSrc = new URL('./pdf-worker.js', import.meta.url).href;

/** The words lie invisible above the picture of the page, so that they can be selected. Their sizes are those of the document, and nothing of a theme. */
const WORDS = `
.pdf-words { position: absolute; inset: 0; overflow: clip; line-height: 1; text-align: initial; text-size-adjust: none; -webkit-text-size-adjust: none; transform-origin: 0 0; --min-font-size: 1; --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size)); --min-font-size-inv: calc(1 / var(--min-font-size)); }
.pdf-words :is(span, br) { position: absolute; color: transparent; white-space: pre; cursor: text; transform-origin: 0% 0%; }
.pdf-words > :not(.markedContent), .pdf-words .markedContent span:not(.markedContent) { --font-height: 0; --scale-x: 1; --rotate: 0deg; font-size: calc(var(--text-scale-factor) * var(--font-height)); transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv)); }
.pdf-words .markedContent { display: contents; }
`;

function Page({ document: pdf, nth, width }: { document: PDFDocumentProxy; nth: number; width: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  const [isNear, setNear] = useState(false);
  useEffect(() => {
    const seen = new IntersectionObserver(([entry]) => setNear(entry!.isIntersecting), { rootMargin: '800px' });
    seen.observe(box.current!);
    return () => seen.disconnect();
  }, []);
  useEffect(() => {
    let late = false;
    if (isNear && !page) void pdf.getPage(nth).then((found) => late || setPage(found), () => {});
    return () => void (late = true);
  }, [isNear, page, pdf, nth]);
  const scale = page ? width / page.getViewport({ scale: 1 }).width : 1;
  const height = page ? page.getViewport({ scale }).height : width * 1.414;
  useEffect(() => {
    if (!page || !isNear) return;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    // Sharp also where a point has several pixels.
    const dense = Math.min(window.devicePixelRatio || 1, 3);
    canvas.width = Math.floor(viewport.width * dense);
    canvas.height = Math.floor(viewport.height * dense);
    const words = document.createElement('div');
    words.className = 'pdf-words';
    const at = box.current!;
    const drawing = page.render({ canvas, viewport, transform: [dense, 0, 0, dense, 0, 0] });
    const text = new TextLayer({ textContentSource: page.streamTextContent(), container: words, viewport });
    // Only a finished one takes the place of the one before, so nothing flickers while the panel becomes wider.
    drawing.promise.then(() => at.replaceChildren(canvas, words), () => {});
    text.render().catch(() => {});
    return () => {
      drawing.cancel();
      text.cancel();
    };
  }, [page, isNear, scale]);
  return <div ref={box} className="pdf-page" aria-label={`Page ${nth}`} role="group" style={{ width, height, '--total-scale-factor': scale } as React.CSSProperties} />;
}

/** `data`: the file in base64. */
export default function Pdf({ data }: { data: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [state, setState] = useState<{ pdf?: PDFDocumentProxy; error?: string }>({});
  useEffect(() => {
    const look = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width)));
    look.observe(box.current!);
    return () => look.disconnect();
  }, []);
  useEffect(() => {
    // Without a viewer around it, what a document wants to run does not run.
    const loading = getDocument({ data: Uint8Array.from(atob(data), (c) => c.charCodeAt(0)) });
    let late = false;
    loading.promise.then((pdf) => late || setState({ pdf }), (e: Error) => late || setState({ error: e.name === 'PasswordException' ? 'This document has a password' : 'This document could not be read' }));
    return () => {
      late = true;
      void loading.destroy();
    };
  }, [data]);
  return (
    <div ref={box} className="pdf">
      <style>{WORDS}</style>
      {state.error && <p role="status">{state.error}</p>}
      {state.pdf && width > 0 && Array.from({ length: state.pdf.numPages }, (_, i) => <Page key={i} document={state.pdf!} nth={i + 1} width={width} />)}
    </div>
  );
}
