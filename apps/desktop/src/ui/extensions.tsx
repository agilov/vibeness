import { Component, useEffect, useState, type ReactNode } from 'react';
import type { ExtensionMeta, UiExtensionSlot } from '../server/extensions';
import { apiUrl, getApiOrigin } from './api';

export interface LoadedUiExtension {
  meta: ExtensionMeta;
  extension: {
    id?: string;
    slot?: UiExtensionSlot;
    css?: string;
    render?: (ctx: { apiBase: string }) => ReactNode;
  } | null;
}

type ExtListener = (exts: LoadedUiExtension[]) => void;
const listeners = new Set<ExtListener>();
let latestExtensions: LoadedUiExtension[] = [];

async function reloadExtensions() {
  try {
    const base = getApiOrigin();
    const mod = (await import(
      /* @vite-ignore */ `${base}/__vibeness/extensions-registry.js?t=${Date.now()}`
    )) as { extensions?: LoadedUiExtension[]; default?: LoadedUiExtension[] };
    const next = mod.extensions ?? mod.default ?? [];
    if (Array.isArray(next)) {
      latestExtensions = next;
      // Apply any custom CSS declared by extensions
      const cssElId = 'vibeness-custom-ext-css';
      let styleEl = document.getElementById(cssElId) as HTMLStyleElement | null;
      const cssText = next
        .map((e) => e.extension?.css || '')
        .filter(Boolean)
        .join('\n');
      if (cssText) {
        if (!styleEl) {
          styleEl = document.createElement('style');
          styleEl.id = cssElId;
          document.head.appendChild(styleEl);
        }
        styleEl.textContent = cssText;
      } else if (styleEl) {
        styleEl.remove();
      }
      for (const fn of listeners) fn(latestExtensions);
    }
  } catch {
    // ignore empty/broken extensions
  }
}

let started = false;
export function initExtensionsLiveLoader() {
  if (started || typeof window === 'undefined') return;
  started = true;
  void reloadExtensions();
  if (typeof EventSource !== 'undefined') {
    try {
      const es = new EventSource(apiUrl('/extensions/events'));
      es.onmessage = () => void reloadExtensions();
    } catch {
      // ignore
    }
  }
}

class ExtBoundary extends Component<{ id: string; children: ReactNode }, { err: string | null }> {
  state = { err: null as string | null };
  static getDerivedStateFromError(e: Error) {
    return { err: e.message };
  }
  render() {
    if (this.state.err) {
      return (
        <div style={{ fontSize: 11, color: '#f87171', padding: '3px 6px' }}>
          Extension “{this.props.id}” error: {this.state.err}
        </div>
      );
    }
    return this.props.children;
  }
}

export function ExtensionSlot({ slot }: { slot: UiExtensionSlot }) {
  const [exts, setExts] = useState<LoadedUiExtension[]>(() => latestExtensions);

  useEffect(() => {
    initExtensionsLiveLoader();
    setExts(latestExtensions);
    const onUpdate = (next: LoadedUiExtension[]) => setExts(next);
    listeners.add(onUpdate);
    return () => {
      listeners.delete(onUpdate);
    };
  }, []);

  const matched = exts.filter((e) => e.extension && e.extension.slot === slot && e.extension.render);
  if (matched.length === 0) return null;

  const apiBase = getApiOrigin();
  return (
    <div className="vn-ext-slot" data-ext-slot={slot}>
      {matched.map((e) => (
        <ExtBoundary key={`${e.meta.id}_${e.meta.updatedAt}`} id={e.meta.id}>
          {e.extension!.render!({ apiBase })}
        </ExtBoundary>
      ))}
    </div>
  );
}
