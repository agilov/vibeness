import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

/**
 * A picture opened large over the whole window. The chat and the composer open it by
 * `openImagePreview`; the composer builds its chips by hand outside React, so the call
 * goes through a window event rather than a context.
 */

const OPEN_EVENT = 'vibeness:image-preview';

interface ImagePreview {
  src: string;
  alt: string;
}

export function openImagePreview(src: string, alt: string): void {
  window.dispatchEvent(new CustomEvent<ImagePreview>(OPEN_EVENT, { detail: { src, alt } }));
}

export function ImageLightbox() {
  const [image, setImage] = useState<ImagePreview | null>(null);

  useEffect(() => {
    const onOpen = (e: Event) => setImage((e as CustomEvent<ImagePreview>).detail);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, []);

  useEffect(() => {
    if (!image) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      setImage(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [image]);

  if (!image) return null;

  return createPortal(
    <div
      className="vn-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={image.alt}
      onClick={() => setImage(null)}
    >
      <img className="vn-lightbox-image" src={image.src} alt={image.alt} />
      <div className="vn-lightbox-caption">{image.alt}</div>
      <button
        type="button"
        className="vn-lightbox-close"
        aria-label="Close"
        onClick={() => setImage(null)}
      >
        <X size={16} />
      </button>
    </div>,
    document.body,
  );
}
