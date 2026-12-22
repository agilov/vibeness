# Vibeness Relay (Open Source)

Zero-knowledge End-to-End Encrypted (E2EE) WebSocket relay for **Vibeness** built on **Cloudflare Workers + Durable Objects (WebSocket Hibernation API)**.

- **Zero-knowledge**: The relay only sees opaque AES-256-GCM frames and `nodeId` routing headers. Prompts, code, terminal I/O, and harness credentials are encrypted end-to-end between `vibenessd` and your Vibeness Desktop/Mobile client (ECDH P-256 + HKDF-SHA256 + AES-256-GCM).
- **Near-zero idle cost**: Uses Durable Objects WebSocket Hibernation so idle daemons keep persistent outbound WSS connections open with **$0 duration charges**.
- **Works behind NAT & corporate firewalls**: `vibenessd` initiates an outbound `443/tcp` WSS connection — no open inbound ports or VPN required.

## Self-host on your Cloudflare account (1 minute)

```bash
bun install            # from the monorepo root
cd apps/relay
npx wrangler login
npx wrangler deploy
```

You'll get a URL like `https://vibeness-relay.<your-subdomain>.workers.dev` (or attach a custom domain like `relay.yourdomain.com` in Cloudflare Workers → Triggers).

### Optional: restrict your self-hosted relay with a shared access token
1. Set `RELAY_AUTH_MODE = "token"` in `wrangler.toml`.
2. Run `npx wrangler secret put RELAY_ACCESS_TOKEN`.
3. Deploy again (`npx wrangler deploy`).

## Connect `vibenessd`

```bash
VIBENESS_RELAY_URL=wss://relay.yourdomain.com vibenessd
# Print pairing token & QR code:
vibenessd pair
```
