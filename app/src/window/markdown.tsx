/** `@vibeness/markdown`: exists once in a window, so that a copy of a feature needs no packages. */
import { Check, Code as Source, Copy, Eye, Play } from 'lucide-react';
import { createContext, lazy, memo, Suspense, useContext, useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { remarkColors } from '../../../packages/ui/src/colors.ts';
import { copyText } from '../sdk/copy.ts';
import { SmallPage } from './small-page.tsx';
import { isShell, languageOf, linesOf, tokensOf, type Token } from './syntax.ts';

export { languageOfFile } from './syntax.ts';

/** Commands that were run from an answer. Without `ended`, they still go on. */
export interface RunState {
  ended?: { code: number | null; output: string };
}
/** What can be done with what an answer says. Without one of these, there is no button for it. */
export interface MarkdownActions {
  /** Runs commands where the user sees them. */
  onRun?(commands: string): void;
  /** What came of it the last time. */
  ranOf?(commands: string): RunState | undefined;
  /** Whether this is a file that can be opened. Null as long as nobody knows. */
  fileOf?(text: string): { path: string; line?: number } | null;
  onFile?(file: { path: string; line?: number }, event: MouseEvent): void;
  onFileMenu?(file: { path: string; line?: number }, event: MouseEvent): void;
}
const Actions = createContext<MarkdownActions>({});
/** Around everything whose Markdown can do more. */
export const MarkdownFor = ({ actions, children }: { actions: MarkdownActions; children: ReactNode }) => <Actions.Provider value={actions}>{children}</Actions.Provider>;

const colored = (tokens: Token[]) => tokens.map(({ text, kind }, i) => (kind ? <span key={i} className={`code-${kind}`}>{text}</span> : text));
/** Text in the colours of its language: a name such as `ts`, or null for none. */
export const Code = memo(function Code({ text, language }: { text: string; language: string | null }) {
  return <>{useMemo(() => colored(tokensOf(text, language ?? '')), [text, language])}</>;
});
/** One element for each line. */
export const codeLines = (text: string, language: string | null): ReactNode[] => linesOf(text, language ?? '').map(colored);

/** A button that says for a moment that it has done it. */
export function CopyButton({ text, label = 'Copy', size = 13 }: { text: string | (() => string); label?: string; size?: number }) {
  const [state, setState] = useState<'copied' | 'failed' | null>(null);
  useEffect(() => {
    if (!state) return;
    const timer = setTimeout(() => setState(null), 1_600);
    return () => clearTimeout(timer);
  }, [state]);
  const says = state === 'copied' ? 'Copied' : state === 'failed' ? 'Could not be copied' : label;
  return (
    <button type="button" className="code-button" data-state={state ?? undefined} aria-label={says} title={says} onClick={() => void copyText(typeof text === 'string' ? text : text()).then(() => setState('copied'), () => setState('failed'))}>
      {state === 'copied' ? <Check size={size} /> : <Copy size={size} />}
    </button>
  );
}

const Formula = lazy(() => import('./formula.tsx'));
const Diagram = lazy(() => import('./diagram.tsx'));
const Pages = lazy(() => import('./pdf.tsx'));
/** A PDF, with the file in base64. */
export const Pdf = ({ data }: { data: string }) => <Suspense fallback={null}><Pages data={data} /></Suspense>;

interface Node {
  type: string;
  value?: string;
  tagName?: string;
  properties?: { className?: unknown; dataFile?: unknown };
  children?: Node[];
}
const textOf = (node: Node): string => node.value ?? (node.children ?? []).map(textOf).join('');

function Block({ node }: { node?: Node }) {
  const { onRun, ranOf } = useContext(Actions);
  const code = node?.children?.find((c) => c.tagName === 'code');
  const classes = code?.properties?.className;
  const name = Array.isArray(classes) ? (/^language-(.+)$/.exec(String(classes[0]))?.[1] ?? '') : '';
  const text = node ? textOf(node).replace(/\n$/, '') : '';
  const isMarkdown = /^(md|markdown|mdx)$/i.test(name);
  const isDiagram = /^mermaid$/i.test(name);
  const isPicture = /^svg$/i.test(name) || (/^xml$/i.test(name) && /^\s*<svg\b/i.test(text));
  const isPage = /^html?$/i.test(name);
  const hasPreview = isMarkdown || isDiagram || isPicture || isPage;
  // Only a page can do something, so it waits until somebody wants it.
  const [isSource, setSource] = useState(isPage);
  const ran = isShell(name) ? ranOf?.(text) : undefined;
  const isRunning = ran !== undefined && !ran.ended;
  if (/^(?:math|latex|tex|katex)$/i.test(name) && !/\\(?:documentclass|begin\{document\}|usepackage)/.test(text)) return <Suspense fallback={<pre><code>{text}</code></pre>}><Formula text={text} isBlock /></Suspense>;
  const source = <pre><code><Code text={text} language={languageOf(isPicture ? 'html' : name)} /></code></pre>;
  const preview = () =>
    isMarkdown ? <div className="code-preview"><Markdown text={text} /></div>
    : isDiagram ? <Suspense fallback={source}><Diagram text={text}>{source}</Diagram></Suspense>
    : isPicture ? <div className="code-drawn"><img src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(/\sxmlns=/.test(text) ? text : text.replace(/<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"'))}`} alt="Picture" /></div>
    : <SmallPage text={text} />;
  const block = (
    <div className="code-block" data-preview={hasPreview && !isSource}>
      {hasPreview && !isSource ? preview() : source}
      <div className="code-buttons">
        {hasPreview && <button type="button" className="code-button" aria-label={isSource ? 'Show the preview' : 'Show the source'} title={isSource ? 'Show the preview' : 'Show the source'} onClick={() => setSource(!isSource)}>{isSource ? <Eye size={13} /> : <Source size={13} />}</button>}
        {onRun && isShell(name) && text.trim() !== '' && <button type="button" className="code-button" disabled={isRunning} aria-label={ran?.ended ? 'Run again' : 'Run in the terminal'} title={isRunning ? 'It runs in the terminal' : ran?.ended ? 'Run again in the terminal' : 'Run in the terminal'} onClick={() => onRun(text)}><Play size={13} /></button>}
        <CopyButton text={text} />
      </div>
    </div>
  );
  if (!ran) return block;
  const { ended } = ran;
  return (
    <div className="code-ran">
      {block}
      {!ended ? <p role="status">Running in the terminal…</p> : (
        <details>
          <summary data-failed={ended.code !== 0}>{ended.code === 0 ? 'Done' : ended.code === null ? 'Ended' : `Failed with exit code ${ended.code}`}</summary>
          <pre>{ended.output || 'It has said nothing.'}</pre>
        </details>
      )}
    </div>
  );
}

function FileLink({ text, children }: { text: string; children: ReactNode }) {
  const { fileOf, onFile, onFileMenu } = useContext(Actions);
  const file = fileOf?.(text);
  if (!file) return children;
  return <button type="button" className="code-file" title={file.path} onClick={(e) => onFile?.(file, e)} onContextMenu={(e) => { e.preventDefault(); onFileMenu?.(file, e); }}>{children}</button>;
}

/** `cart.ts:12` looks like an address with a scheme, and is a line of a file. So does a drive of Windows. */
const isPlace = (href: string) => /^(?:[a-z]:[\\/]|[\w.@-]+:\d+(?:[:-]\d+)?$)/i.test(href);
const isAddress = (href: string) => /^(?:[a-z][a-z\d+.-]*:|#|\/\/)/i.test(href) && !isPlace(href);
function Link({ href = '', children }: { href?: string; children?: ReactNode }) {
  const link = <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>;
  if (isAddress(href) && !href.startsWith('file:')) return link;
  let path = href.replace(/^file:\/\//, '').replace(/#L(\d+).*$/, ':$1');
  try {
    path = decodeURIComponent(path);
  } catch {
    // Then it is meant as it stands there.
  }
  return <FileLink text={path}>{children}</FileLink>;
}

/** Its paragraphs, headings, blocks and points of lists, each as Markdown of its own, for whoever wants to say something about one of them. */
export function piecesOf(text: string): string[] {
  const pieces: string[] = [];
  for (const node of unified().use(remarkParse).use(remarkGfm).parse(text).children) {
    for (const { position } of node.type === 'list' ? node.children : [node]) {
      const from = position!.start.offset!;
      // A point that stands further in takes what is below it along, which would else be code.
      const inset = ' '.repeat(position!.start.column - 1);
      const piece = text.slice(from, position!.end.offset!).trimEnd();
      if (!piece) continue;
      // Some write a list without the signs of one: a sentence in each line, or something that begins anew in each. Words that only go on in
      // the next line rarely begin with a capital every time.
      const lines = node.type === 'paragraph' ? piece.split('\n') : [];
      if ((lines.length > 1 && lines.every((line) => /[.;:!?][*_`)]*\s*$/.test(line))) || (lines.length > 2 && lines.every((line) => /^[*_`]*[\p{Lu}\p{N}]/u.test(line)))) pieces.push(...lines.map((line) => line.trim()));
      else pieces.push(inset ? piece.replaceAll(`\n${inset}`, '\n') : piece);
    }
  }
  return pieces;
}

/** A name with an ending, with or without the way to it, and perhaps a line. Whether there is such a file is found out later. */
const NAMED = /(?<![\p{L}\p{N}_@/:.~\\-])(?:~\/|\.{1,2}\/|\/)?(?:[\p{L}\p{N}_@.+-]+\/)*[\p{L}\p{N}_@.+-]*[\p{L}\p{N}_]\.[a-z][a-z\d]{0,9}(?::\d+(?:[:-]\d+)?)?(?![\p{L}\p{N}_/@]|\.\p{L})/giu;
interface Said {
  type: string;
  value?: string;
  children?: Said[];
  data?: { hName: string; hProperties: Record<string, unknown> };
}
/** Files that an answer names in the middle of a sentence. */
function remarkFiles() {
  const split = (node: Said): Said[] => {
    const text = node.value ?? '';
    const out: Said[] = [];
    let end = 0;
    for (const { 0: name, index } of text.matchAll(NAMED)) {
      if (index > end) out.push({ type: 'text', value: text.slice(end, index) });
      out.push({ type: 'fileName', data: { hName: 'span', hProperties: { dataFile: name } }, children: [{ type: 'text', value: name }] });
      end = index + name.length;
    }
    return out.length === 0 ? [node] : end < text.length ? [...out, { type: 'text', value: text.slice(end) }] : out;
  };
  const walk = (node: Said): void => {
    node.children = node.children?.flatMap((child) => {
      if (child.type === 'text') return split(child);
      if (!/^link/.test(child.type)) walk(child);
      return [child];
    });
  };
  return (tree: unknown): void => walk(tree as Said);
}

/**
 * Formulas are taken out before Markdown reads the text, which would else find emphasis and escapes in them. Each becomes code that begins with a sign
 * nobody types. As with Pandoc, a single dollar only begins one if there is no space behind it, and ends one before anything but a digit, so that prices
 * stay prices. Code is left alone.
 */
const [FORMULA, FORMULA_BLOCK] = ['\uE001', '\uE002'];
const IN_MATH = /(^|\n)([ \t]*(?:`{3,}|~{3,}))[^\n]*\n[\s\S]*?(?:\n\2[`~]*[ \t]*(?=\n|$)|$)|(`+)(?!`)[\s\S]*?[^`]\3(?!`)|\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<![\\$\w])\$(?![\s$])((?:\\[^\n]|[^$\\\n])+?)(?<!\s)\$(?![\d$\w])/g;
export function withFormulas(text: string): string {
  if (!/\$|\\[([]/.test(text)) return text;
  return text.replace(IN_MATH, (whole, _line, _fence, _tick, dollars?: string, brackets?: string, round?: string, single?: string) => {
    const block = dollars ?? brackets;
    const said = (block ?? round ?? single)?.trim();
    if (!said || said.includes('`')) return whole;
    // `$HOME and $PATH` is no formula: one has a sign, a command or a single letter in it.
    if (single !== undefined && !/[\\^_=+*/<>|]|^\p{L}$|^[\d.,]+$/u.test(said)) return whole;
    // One line each, also inside of a list or a quote.
    return `\`${block ? FORMULA_BLOCK : FORMULA}${said.replace(/\s*\n[>\s]*/g, ' ')}\``;
  });
}
function CodeOrFormula({ text, children }: { text: string; children?: ReactNode }) {
  const sign = text[0];
  if (sign !== FORMULA && sign !== FORMULA_BLOCK) return <FileLink text={text}><code>{children}</code></FileLink>;
  const said = text.slice(1);
  return <Suspense fallback={<code>{said}</code>}><Formula text={said} isBlock={sign === FORMULA_BLOCK} /></Suspense>;
}

const plugins = [remarkGfm, remarkFiles, remarkColors];
const components: Components = {
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
  pre: ({ node }) => <Block node={node as Node} />,
  code: ({ node, children }) => <CodeOrFormula text={node ? textOf(node as Node) : ''}>{children}</CodeOrFormula>,
  span: ({ node, ...props }) => {
    const name = (node as Node | undefined)?.properties?.dataFile;
    return typeof name === 'string' ? <FileLink text={name}>{props.children}</FileLink> : <span {...props} />;
  },
  table: ({ node: _, ...props }) => <div className="dt-table"><table {...props} /></div>,
  // A picture from elsewhere would be loaded without a question, and its address can carry away what the agent knows.
  img: ({ src, alt }) => <a href={typeof src === 'string' ? src : undefined} target="_blank" rel="noreferrer noopener">{alt || 'Picture'}</a>,
};

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="dt-markdown">
      <ReactMarkdown remarkPlugins={plugins} components={components} urlTransform={(href) => (isPlace(href) || /^file:\/\//i.test(href) ? href : defaultUrlTransform(href))}>{withFormulas(text)}</ReactMarkdown>
    </div>
  );
});
