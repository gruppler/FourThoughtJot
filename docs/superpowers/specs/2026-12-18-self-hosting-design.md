# Self-hosting Jot on any node

## Why

Jot's first release should be easy to run beside any Rhizome node. Today every setup needs a reverse proxy that splits paths between the static build and Rhizome (Caddy, nginx, or Nginx Proxy Manager). Most node operators run none of these. Many reach their machine through a tunnel instead (Tailscale, Cloudflare Tunnel), and a tunnel points at one address.

## Goals

- One port serves the app and the node's API, so any tunnel or proxy needs one rule.
- The setup stays safe: Rhizome sees the browser's real scheme and host, so writes pass its origin check, and no client can forge the forwarded headers Rhizome trusts.
- Each common way of reaching a node has a short recipe in the README.
- Docker users can run Jot and Rhizome without Caddy.

## Non-goals

- TLS in `serve.mjs`. Tunnels and proxies terminate HTTPS.
- Changes to Rhizome.
- Changes to the existing Caddy, nginx, NPM and compose setups.

## Approaches

1. **Proxy mode in `serve.mjs` (chosen).** It already serves the build with no dependencies. Adding a proxy for `/api`, `/ws` and `/.well-known` gives one port with nothing new to install.
2. **Ship Caddy as the one-port server.** Caddy handles headers well, but it is another program to install, and its automatic HTTPS clashes with tunnels that terminate TLS themselves.
3. **Serve the PWA from Rhizome.** This needs changes in John's repository, and Jot's release cycle would follow Rhizome's.

## Design

`deploy/serve.mjs` reads three new settings:

| Variable | Meaning |
| --- | --- |
| `JOT_RHIZOME` | Rhizome's URL, for example `http://127.0.0.1:4444`. When set, `serve.mjs` forwards `/api`, `/api/*`, `/ws/*` (including websocket upgrades) and `/.well-known/*` there. Unset keeps today's 404. |
| `JOT_PUBLIC_URL` | The address people open, for example `https://jot.example.ts.net`. When set, it fixes the scheme and host sent to Rhizome. |
| `JOT_TRUSTED_PROXY_IPS` | Comma-separated addresses of a proxy or tunnel in front of `serve.mjs`. From these, `serve.mjs` accepts the rightmost `X-Forwarded-Proto`, `X-Forwarded-Host` and `X-Forwarded-For` values. |

For every forwarded request `serve.mjs`:

- removes `Forwarded`, `X-Real-IP` and every `X-Forwarded-*` header the client sent, and the hop-by-hop headers;
- sets `X-Forwarded-Proto` and `X-Forwarded-Host` from `JOT_PUBLIC_URL`, else from a trusted proxy's headers, else `http` and the request's `Host`;
- sets `X-Forwarded-For` to the trusted proxy's rightmost value, else the connecting address;
- passes `Host` through unchanged;
- answers 502 when Rhizome is unreachable.

Always setting these headers also matters for Rhizome's local-only checks: a visitor relayed through loopback never looks like a local operator, because Rhizome treats any forwarded header as remote.

Rhizome runs with `RHIZOME_TRUSTED_PROXY_IPS` set to the address `serve.mjs` connects from (`127.0.0.1` on one host).

### Docker

- `Dockerfile` at the repository root: builds the PWA and runs `serve.mjs` on `0.0.0.0:4450`.
- `deploy/docker-compose.tunnel.yml`: Jot and Rhizome on a private network with fixed addresses. Rhizome trusts Jot's address. Jot publishes `127.0.0.1:4450` by default, for a tunnel or proxy on the host.

### README recipes

Tailscale Serve and Funnel, Cloudflare Tunnel, Caddy, nginx or Traefik pointing at the one port, Nginx Proxy Manager, and LAN only. The LAN recipe notes that browsers install the app, run its service worker and show notifications only over HTTPS or on localhost.

## Left to the builder

Header and error-message wording, test structure, and the order of README sections.
