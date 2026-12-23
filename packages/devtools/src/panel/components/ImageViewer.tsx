import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';

interface ShownImage {
  src: string;
  name: string;
}

const SHOW_IMAGE = 'vibeness-web:show-image';

/** Opens a picture over the whole panel. Works from React and from the composer's plain DOM chips alike. */
export function showImage(src: string, name: string): void {
  window.dispatchEvent(new CustomEvent<ShownImage>(SHOW_IMAGE, { detail: { src, name } }));
}

/**
 * A picture over the whole panel: fitted to it at first, at its own size after a click on it.
 * Esc, the backdrop or × close it; Esc then does not fold the panel.
 */
export function ImageViewer() {
  const [image, setImage] = useState<ShownImage | null>(null);
  const [actualSize, setActualSize] = useState(false);

  useEffect(() => {
    const onShow = (e: Event) => {
      setImage((e as CustomEvent<ShownImage>).detail);
      setActualSize(false);
    };
    window.addEventListener(SHOW_IMAGE, onShow);
    return () => window.removeEventListener(SHOW_IMAGE, onShow);
  }, []);

  useEffect(() => {
    if (!image) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Before the panel's own Esc, which would fold the whole window.
      e.preventDefault();
      e.stopImmediatePropagation();
      setImage(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [image]);

  if (!image) return null;

  // Into the body: a parent with a transform or containment would otherwise be what it covers.
  return createPortal(
    <div
      className="dt-image-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={image.name}
      data-size={actualSize ? 'actual' : 'fit'}
      onClick={() => setImage(null)}
    >
      <div className="dt-image-viewer-bar" onClick={(e) => e.stopPropagation()}>
        <span className="dt-image-viewer-name" title={image.name}>
          {image.name}
        </span>
        <span className="dt-image-viewer-hint">
          {actualSize ? 'Click to fit' : 'Click for actual size'}
        </span>
        <button
          type="button"
          className="dt-image-viewer-close"
          aria-label="Close"
          title="Close (Esc)"
          onClick={() => setImage(null)}
        >
          <X size={14} />
        </button>
      </div>
      <div className="dt-image-viewer-stage">
        <img
          src={image.src}
          alt={image.name}
          onClick={(e) => {
            e.stopPropagation();
            setActualSize((v) => !v);
          }}
        />
      </div>
    </div>,
    document.body,
  );
}
