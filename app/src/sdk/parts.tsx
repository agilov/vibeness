/** Parts that look like the message field, for what is added to it. Their styles are in `src/window/parts.css`. */
import type { ComponentType, ReactNode } from 'react';
import { keepInView, usePopover } from './popover.ts';

export type Icon = ComponentType<{ size?: number; className?: string }>;

/** A small button with an icon, as in the message field. `isOn`: what it has started goes on. */
export function IconButton({ label, about, icon: Sign, isOn, disabled, onClick }: { label: string; about?: string; icon: Icon; isOn?: boolean; disabled?: boolean; onClick(): void }) {
  return (
    <button type="button" className="vx-icon-button" aria-label={label} title={about ?? label} aria-pressed={isOn} data-on={isOn} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
      <Sign size={15} />
    </button>
  );
}

export interface MenuItem {
  title: string;
  icon?: Icon;
  /** Muted, at the right. */
  hint?: string;
  /** One of several, of which one is chosen. */
  checked?: boolean;
  disabled?: boolean;
  run(): void;
}

/** A button that opens a menu above it. `children` is what the button shows. */
export function Menu({ label, about, items, children }: { label: string; about?: string; items: MenuItem[]; children: ReactNode }) {
  const { ref, isOpen, setOpen, close } = usePopover();
  return (
    <div className="vx-menu" ref={ref}>
      <button type="button" className="vx-menu-button" data-open={isOpen} aria-haspopup="menu" aria-expanded={isOpen} aria-label={label} title={about ?? label} onClick={() => setOpen(!isOpen)}>{children}</button>
      {isOpen && (
        <div ref={keepInView} className="vx-menu-list" role="menu" aria-label={label}>
          {items.map(({ title, icon: Sign, hint, checked, disabled, run }, at) => (
            <button key={at} type="button" role={checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={checked} disabled={disabled} className="vx-menu-item" onClick={() => { close(); run(); }}>
              {Sign && <Sign size={13} className="vx-menu-icon" />}
              <span className="vx-menu-title">{title}</span>
              {hint && <span className="vx-menu-hint">{hint}</span>}
              {checked && <svg className="vx-menu-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
