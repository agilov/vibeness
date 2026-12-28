import { FolderOpen } from 'lucide-react';
import { useState } from 'react';

interface Props {
  label: string;
  value: string;
  onChange(folder: string): void;
  /** `v.base.call`. */
  call<R>(action: string, args?: unknown): Promise<R>;
}

/** A folder of this computer, chosen in the dialog of the system. Where there is none, its path can be written. */
export function FolderField({ label, value, onChange, call }: Props) {
  const [isOpen, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const choose = async () => {
    setOpen(true);
    try {
      const chosen = await call<string | null>('folders.pick', { at: value });
      if (chosen) onChange(chosen);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
    setOpen(false);
  };
  return (
    <>
      <button type="button" className="ds-input" aria-label={`${label}: ${value || 'not chosen'}`} title={value} disabled={isOpen} onClick={() => void choose()} style={{ display: 'flex', alignItems: 'center', gap: 8, textAlign: 'left', cursor: 'pointer' }}>
        <FolderOpen size={14} style={{ flex: 'none', color: 'var(--accent-text)' }} />
        <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', ...(value ? { fontFamily: 'var(--font-mono)' } : { color: 'var(--text-muted)' }) }}>{value || 'No folder chosen'}</span>
        <span style={{ flex: 'none', color: 'var(--text-secondary)', fontWeight: 500 }}>{isOpen ? 'Choosing…' : 'Choose…'}</span>
      </button>
      {error && <input className="ds-input" aria-label={label} placeholder="/path/to/folder" spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} />}
      {error && <span role="alert" style={{ color: 'var(--danger)', fontSize: 'var(--font-size-sm)', lineHeight: 'var(--leading-sm)' }}>{error}</span>}
    </>
  );
}
