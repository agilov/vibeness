import { memo } from 'react';
import { MarkdownTextPrimitive } from '@assistant-ui/react-markdown';
import remarkGfm from 'remark-gfm';
import { remarkColors } from '@vibeness/ui/colors';

const remarkPlugins = [remarkGfm, remarkColors];

export const MarkdownText = memo(function MarkdownText() {
  return (
    <MarkdownTextPrimitive
      remarkPlugins={remarkPlugins}
      className="dt-markdown"
    />
  );
});
