import { ArrowLeft } from 'lucide-react';
import { Activity, useEffect, type ReactNode } from 'react';

/** Keep the originating screen and its local state, but suspend its UI and shortcuts. */
export function FocusedPage({ page, onBack, children }: {
  page: ReactNode;
  onBack: () => void;
  children: ReactNode;
}) {
  const active = page != null;
  useEffect(() => {
    if (!active) return;
    // Let a popover inside the page handle Escape first.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat) return;
      event.preventDefault();
      onBack();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, onBack]);

  return (
    <>
      <Activity mode={active ? 'hidden' : 'visible'}>{children}</Activity>
      {active && (
        <div className="vn-app-shell vn-focused-page">
          <header className="vn-topbar" data-quiet="true" data-tauri-drag-region>
            <div className="vn-topbar-left">
              <button type="button" className="vc-back-btn" title="Back (Esc)" aria-keyshortcuts="Escape" autoFocus onClick={onBack}>
                <ArrowLeft size={14} /> Back
              </button>
            </div>
          </header>
          <main className="dt-shell vn-main" data-stage="chat">{page}</main>
        </div>
      )}
    </>
  );
}
