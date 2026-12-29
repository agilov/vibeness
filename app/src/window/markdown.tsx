/** `@vibeness/markdown`: exists once in a window, so that a copy of a feature needs no packages. */
import { memo } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { remarkColors } from '../../../packages/ui/src/colors.ts';

const plugins = [remarkGfm, remarkColors];
const components: Components = {
  a: ({ node: _, ...props }) => <a {...props} target="_blank" rel="noreferrer noopener" />,
  table: ({ node: _, ...props }) => <div className="dt-table"><table {...props} /></div>,
  // A picture from elsewhere would be loaded without a question, and its address can carry away what the agent knows.
  img: ({ src, alt }) => <a href={typeof src === 'string' ? src : undefined} target="_blank" rel="noreferrer noopener">{alt || 'Picture'}</a>,
};

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="dt-markdown">
      <ReactMarkdown remarkPlugins={plugins} components={components}>{text}</ReactMarkdown>
    </div>
  );
});
