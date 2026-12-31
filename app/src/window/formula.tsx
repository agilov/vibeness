/** Formulas, drawn by the browser itself (MathML), so they need no fonts and no styles. Loaded with the first one. */
import katex from 'katex';
import { useMemo } from 'react';

export default function Formula({ text, isBlock }: { text: string; isBlock: boolean }) {
  const drawn = useMemo(() => {
    try {
      // Without `trust` there are no links and no pictures in it, and with these limits no formula takes forever.
      return katex.renderToString(text, { output: 'mathml', displayMode: isBlock, throwOnError: true, strict: false, trust: false, maxExpand: 500, maxSize: 20 });
    } catch {
      // Not a formula, or one that is still being written.
      return null;
    }
  }, [text, isBlock]);
  return drawn === null ? <code>{text}</code> : <span className="formula" data-block={isBlock || undefined} dangerouslySetInnerHTML={{ __html: drawn }} />;
}
