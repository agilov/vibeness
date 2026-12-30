import { Textarea } from '@vibeness/ui';
import type { ClipboardEvent, ComponentProps } from 'react';

type Props = Omit<ComponentProps<typeof Textarea>, 'value' | 'onChange'> & { value: string; onValue(value: string): void };

/** Hidden like a password. A field for one would silently drop the line breaks of a key in PEM. */
export function SecretInput({ value, onValue, ...props }: Props) {
  /** The one at the end comes along from a terminal and belongs to no key of one line. */
  const paste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const line = /^([^\r\n]+)\r?\n$/.exec(e.clipboardData.getData('text/plain'))?.[1];
    if (line === undefined) return;
    e.preventDefault();
    const { selectionStart: from, selectionEnd: to } = e.currentTarget;
    onValue(value.slice(0, from) + line + value.slice(to));
  };
  return (
    <Textarea
      {...props}
      className="vault-secret"
      autoComplete="off"
      rows={Math.min(value.split('\n').length, 4)}
      value={value}
      onPaste={paste}
      onChange={(e) => onValue(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.currentTarget.form?.requestSubmit();
      }}
    />
  );
}
