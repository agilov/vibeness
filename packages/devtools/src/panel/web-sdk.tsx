import type { ReactNode } from 'react';
import type { FileAttachment, WebToolSlot } from '../core/types';
export type { WebToolSlot };
export { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export interface WebToolPageApi {
  readonly window: Window | null;
  readonly document: Document | null;
  querySelector: <T extends Element = Element>(selector: string) => T | null;
  querySelectorAll: <T extends Element = Element>(selector: string) => T[];
  reload: () => void;
  emit: (eventName: string, detail?: unknown) => void;
}

export interface WebToolServerApi {
  call: <T = unknown>(action: string, payload?: unknown) => Promise<T>;
}

export interface WebToolStorageApi {
  get: <T>(key: string, fallback: T) => T;
  set: <T>(key: string, value: T) => void;
}

export interface WebToolUiKit {
  Button: (props: {
    children: ReactNode;
    onClick?: () => void;
    variant?: 'default' | 'primary' | 'danger' | 'ghost';
    size?: 'sm' | 'md';
    disabled?: boolean;
    type?: 'button' | 'submit';
  }) => ReactNode;
  Toggle: (props: {
    checked: boolean;
    onChange: (checked: boolean) => void;
    label?: string;
    description?: string;
    disabled?: boolean;
  }) => ReactNode;
  Select: (props: {
    value: string;
    onChange: (value: string) => void;
    options: Array<{ value: string; label: string }>;
    label?: string;
    disabled?: boolean;
  }) => ReactNode;
  Input: (props: {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    type?: string;
    label?: string;
    disabled?: boolean;
  }) => ReactNode;
  Badge: (props: {
    children: ReactNode;
    tone?: 'default' | 'accent' | 'success' | 'warn' | 'danger';
  }) => ReactNode;
  Row: (props: {
    children: ReactNode;
    gap?: number;
    justify?: 'start' | 'between' | 'end';
    align?: 'center' | 'start' | 'end';
    wrap?: boolean;
  }) => ReactNode;
  Stack: (props: {
    children: ReactNode;
    gap?: number;
  }) => ReactNode;
  Notice: (props: {
    children: ReactNode;
    tone?: 'info' | 'success' | 'warn' | 'danger';
  }) => ReactNode;
  Code: (props: { children: ReactNode }) => ReactNode;
}

export interface WebToolContext {
  toolId: string;
  expanded: boolean;
  page: WebToolPageApi;
  server: WebToolServerApi;
  storage: WebToolStorageApi;
  log: (action: string, detail?: unknown) => void;
  ui: WebToolUiKit;
}

export interface WebToolMenuActionContext extends WebToolContext {
  insertText: (text: string) => void;
  insertAttachment: (attachment: FileAttachment) => void;
}

export interface WebToolDefinition {
  id: string;
  title: string;
  description?: string;
  category?: string;
  /** Default chat slot where this tool should appear (user can override via Pin in Tools) */
  slot?: Exclude<WebToolSlot, 'none'>;
  /** Optional short label used for compact slot chips & + menu items */
  slotLabel?: string;
  /** Makes the chip stand out, for a state the user should not forget. */
  slotTone?: 'warn';
  /** Optional direct action when invoked from the composer `+` menu (`slot: 'plus-menu'`) */
  onMenuAction?: (ctx: WebToolMenuActionContext) => void | Promise<void>;
  /** Set true if the tool renders extra details when ctx.expanded is true */
  expandable?: boolean;
  /** Optional dedicated single-line renderer for compact mode */
  compact?: (ctx: WebToolContext) => ReactNode;
  render: (ctx: WebToolContext) => ReactNode;
}

/**
 * Define a Web DevTools tool. Export as `export default defineTool({ ... })`
 * from `.vibeness/devtools/local/<name>.tool.tsx` or `.vibeness/devtools/shared/<name>.tool.tsx`.
 */
export function defineTool(def: WebToolDefinition): WebToolDefinition {
  return def;
}

export const WEB_TOOL_UI: WebToolUiKit = {
  Button({ children, onClick, variant = 'default', size = 'sm', disabled, type = 'button' }) {
    return (
      <button
        type={type}
        className="vc-btn"
        data-variant={variant}
        data-size={size}
        disabled={disabled}
        onClick={onClick}
      >
        {children}
      </button>
    );
  },

  Toggle({ checked, onChange, label, description, disabled }) {
    return (
      <label className="vc-toggle-row" data-disabled={Boolean(disabled)}>
        {(label || description) && (
          <span className="vc-toggle-copy">
            {label && <span className="vc-toggle-label">{label}</span>}
            {description && <span className="vc-toggle-desc">{description}</span>}
          </span>
        )}
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          className="vc-switch"
          data-checked={checked}
          disabled={disabled}
          onClick={() => onChange(!checked)}
        >
          <span className="vc-switch-thumb" />
        </button>
      </label>
    );
  },

  Select({ value, onChange, options, label, disabled }) {
    return (
      <label className="vc-field">
        {label && <span className="vc-field-label">{label}</span>}
        <select
          className="vc-select"
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </label>
    );
  },

  Input({ value, onChange, placeholder, type = 'text', label, disabled }) {
    return (
      <label className="vc-field">
        {label && <span className="vc-field-label">{label}</span>}
        <input
          className="vc-input"
          type={type}
          value={value}
          placeholder={placeholder}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
    );
  },

  Badge({ children, tone = 'default' }) {
    return (
      <span className="vc-badge" data-tone={tone}>
        {children}
      </span>
    );
  },

  Row({ children, gap = 8, justify = 'start', align, wrap = true }) {
    return (
      <div
        className="vc-row"
        data-align={align}
        style={{
          gap: `${gap}px`,
          justifyContent:
            justify === 'between' ? 'space-between' : justify === 'end' ? 'flex-end' : 'flex-start',
          flexWrap: wrap ? 'wrap' : 'nowrap',
        }}
      >
        {children}
      </div>
    );
  },

  Stack({ children, gap = 8 }) {
    return (
      <div className="vc-stack" style={{ gap: `${gap}px` }}>
        {children}
      </div>
    );
  },

  Notice({ children, tone = 'info' }) {
    return (
      <div className="vc-notice" data-tone={tone}>
        {children}
      </div>
    );
  },

  Code({ children }) {
    return <pre className="vc-code">{children}</pre>;
  },
};
