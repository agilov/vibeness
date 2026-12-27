import { X } from 'lucide-react';
import { useEffect } from 'react';
import { createPortal } from 'react-dom';

export interface Picture {
  src: string;
  name: string;
}

/** A picture opened large over the whole window. */
export function Lightbox({ picture, onClose }: { picture: Picture; onClose(): void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return createPortal(
    <div className="vn-lightbox" role="dialog" aria-modal="true" aria-label={picture.name} onClick={onClose}>
      <img className="vn-lightbox-image" src={picture.src} alt={picture.name} />
      <div className="vn-lightbox-caption">{picture.name}</div>
      <button type="button" className="vn-lightbox-close" aria-label="Close" onClick={onClose}>
        <X size={16} />
      </button>
    </div>,
    document.body,
  );
}
