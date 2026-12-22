# Vibeness Zero-Build Extensions (`apps/desktop/src/custom/`)

Put your personal UI & Bun server extensions here — **zero build step, zero Bun install required, zero merge conflicts with upstream `main`!**

## 1. UI Extensions (`apps/desktop/src/custom/ui/*.tsx`)
Transpiled on the fly by the embedded `Bun.Transpiler` and hot-reloaded via SSE.

Supported slots:
- `sidebar-top` — right below the Profile switcher
- `sidebar-bottom` — above Customize & Updates in the sidebar footer
- `chat-header` — top strip inside the chat canvas

```tsx
// apps/desktop/src/custom/ui/hello-badge.tsx
export default {
  id: 'hello-badge',
  slot: 'sidebar-bottom',
  render() {
    return (
      <div style={{ fontSize: 11, color: '#a1a1aa', padding: '4px 8px' }}>
        ✦ Custom Vibeness
      </div>
    );
  },
};
```

## 2. Server Extensions (`apps/desktop/src/custom/server/*.ts`)
Executed directly by the compiled `vibeness-server` Bun binary at `/__vibeness/ext/<filename>/<route>`.
Secrets live outside git via `ctx.secrets.get/set`.

```ts
// apps/desktop/src/custom/server/ping.ts
export const routes = {
  '/hello': (_req, _res, ctx) => ({
    ok: true,
    profile: ctx.profileId,
    workspace: ctx.workspace,
  }),
};
```
