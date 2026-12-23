import { API_BASE } from '../server/types';
import {
  hostTransport,
  type SseHandlers,
  type SseSubscription,
} from './host-transport';

declare global {
  interface Window {
    /** API origin set by the development page; see `dev/vite-worlds.ts`. */
    __VIBENESS_DEV_API__?: string;
  }
}

let serverBase = '';
let sessionToken = '';

export function getApiOrigin(): string {
  return serverBase;
}

export function getSessionToken(): string {
  return sessionToken;
}

/** The window and the core start at the same time, and the window is faster. */
async function coreIsUp(origin: string): Promise<void> {
  for (const end = Date.now() + 15_000; Date.now() < end; ) {
    const up = await fetch(`${origin}/__vibeness/health`).then((res) => res.ok, () => false);
    if (up) return;
    await new Promise((resolve) => setTimeout(resolve, 60));
  }
}

export async function initVibenessApi(): Promise<{ port: number; token: string }> {
  // 1. Tauri native desktop runtime: fetch ephemeral port & token via Rust IPC
  const w = window as unknown as { __TAURI_INTERNALS__?: unknown };
  // In development the Tauri window goes through the Vite proxy too, like any browser tab.
  if (w.__TAURI_INTERNALS__ && !import.meta.env.DEV) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const info = (await invoke('get_server_info')) as { port: number; token: string };
      if (info && info.token) {
        serverBase = `http://127.0.0.1:${info.port}`;
        await coreIsUp(serverBase);
        sessionToken = info.token;
        hostTransport.setLocalConfig(serverBase, sessionToken);
        (window as unknown as Record<string, unknown>).__VIBECOOLS_REGISTRY_URL__ =
          `${serverBase}/__vibeness/registry.js`;
        return info;
      }
    } catch (err) {
      console.warn('[vibeness] Tauri IPC fallback:', err);
    }
  }

  // 2. Browser dev mode (Vite proxy -> Bun server)
  const res = await fetch('/__vibeness/dev-bootstrap');
  if (res.ok) {
    const data = (await res.json()) as { port: number; token: string };
    serverBase = window.__VIBENESS_DEV_API__ ?? '';
    sessionToken = data.token;
    hostTransport.setLocalConfig(serverBase, sessionToken);
    (window as unknown as Record<string, unknown>).__VIBECOOLS_REGISTRY_URL__ =
      `${serverBase}/__vibeness/registry.js`;
    return data;
  }

  return { port: 1421, token: '' };
}

export function apiUrl(route: string): string {
  const sep = route.includes('?') ? '&' : '?';
  const base = `${serverBase}${API_BASE}${route}`;
  return sessionToken ? `${base}${sep}token=${encodeURIComponent(sessionToken)}` : base;
}

/** Always calls the local controller server (used for profiles, hosts registry, self-update). */
export function localApiFetch(route: string, init?: RequestInit): Promise<Response> {
  return hostTransport.fetch('local', route, init);
}

/** Routes API calls to the currently active host (local, direct, or E2EE relay). */
export function apiFetch(route: string, init?: RequestInit): Promise<Response> {
  return hostTransport.fetch(hostTransport.getActiveHostId(), route, init);
}

/** Routes API calls to a specific hostId. */
export function hostApiFetch(hostId: string, route: string, init?: RequestInit): Promise<Response> {
  return hostTransport.fetch(hostId, route, init);
}

/** Subscribes to an SSE endpoint on the currently active host (works over local, direct, and E2EE relay). */
export function apiSubscribeSse(route: string, handlers: SseHandlers): SseSubscription {
  return hostTransport.subscribeSse(hostTransport.getActiveHostId(), route, handlers);
}

/** Subscribes to an SSE endpoint on a specific hostId. */
export function hostSubscribeSse(
  hostId: string,
  route: string,
  handlers: SseHandlers,
): SseSubscription {
  return hostTransport.subscribeSse(hostId, route, handlers);
}
