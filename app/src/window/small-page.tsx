import { useEffect, useMemo, useRef, useState } from 'react';

/**
 * Nothing is loaded from elsewhere and nothing is sent there. That the frame does not go somewhere else by itself, with something in the address,
 * the window forbids (`frame-src` in `scripts/release.ts`).
 */
const RULES = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";
/** It says how high it is, and nothing else goes out of it. */
const HEIGHT = "<script>new ResizeObserver(() => parent.postMessage({ height: Math.ceil(document.documentElement.getBoundingClientRect().height) }, '*')).observe(document.documentElement)</script>";
const [LEAST, MOST] = [60, 640];

/** A page that an agent has written into its answer. It runs in a frame that knows nothing of the window around it. */
export function SmallPage({ text }: { text: string }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(200);
  useEffect(() => {
    const hear = ({ source, data }: MessageEvent) => {
      if (source === frame.current?.contentWindow && typeof data?.height === 'number') setHeight(Math.min(MOST, Math.max(LEAST, data.height)));
    };
    window.addEventListener('message', hear);
    return () => window.removeEventListener('message', hear);
  }, []);
  // The rules come first, whatever the page begins with.
  const page = useMemo(() => `<!doctype html><meta http-equiv="Content-Security-Policy" content="${RULES}"><meta charset="utf-8"><style>:root { color-scheme: light; font: 14px/1.5 system-ui, sans-serif } body { margin: 12px }</style>${HEIGHT}${text}`, [text]);
  return <iframe ref={frame} className="code-page" title="Page from the answer" sandbox="allow-scripts" srcDoc={page} style={{ height }} />;
}
