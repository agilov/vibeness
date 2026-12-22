# Security Policy

## Threat Model & Local Dev Protections

Vibeness Web DevTools runs **strictly during local development** (`apply: 'serve'` in Vite — zero bytes are bundled into production builds). Because Vibeness Web DevTools bridges a local browser tab with a local ACP coding agent and optional `.vibeness/web-devtools/*.server.ts` Node.js actions, we enforce multiple layers of local defense:

1. **Per-Server Ephemeral Secret Token**: Each Vite dev server instance generates a 192-bit random token (`crypto.randomBytes(24)`). Every `/__vibeness-web/api/*` and `/__vibeness-web/mcp` request must present this token via the `x-vibeness-web-token` header (or `?token=` for SSE/MCP).
2. **Origin & Fetch Metadata Validation**: Requests with non-localhost `Origin` headers or cross-site `Sec-Fetch-Site` headers are rejected with `403 Forbidden`, preventing arbitrary websites in other browser tabs from triggering local actions (CSRF / DNS rebinding).
3. **Same-Origin `postMessage`**: Host ↔ iframe messaging is pinned to `window.location.origin`.
4. **Path Traversal Guards**: All `.vibeness/web-devtools/` file operations (`run`, `move`, `delete`) verify that resolved paths remain strictly inside `.vibeness/web-devtools/`.

## Reporting a Vulnerability

Please report security issues privately via [GitHub Security Advisories](https://github.com/agilov/vibeness/security/advisories/new) instead of opening a public issue.
