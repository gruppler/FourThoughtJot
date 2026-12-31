# FourThought Jot

Jot is a client for one [Rhizome](https://github.com/speakerjohnash/rhizome) node, called your home node. Rhizome handles federation, so Jot reaches peer and global thoughts through the home node's API and never contacts other nodes.

One repository produces two builds:

- **PWA:** the full client. Browse and search the feed, read threads, reply, vote, attach references, and stake thoughts one at a time or several at once, with Iris suggestions and AI distillation. Chat with Iris, give her documents to read, and stake the thoughts she proposes. Drafts and an outbox of stakes and votes survive going offline.
- **Browser extension** (Chrome and Firefox, Manifest V3): a popup for staking a thought quickly from any page, pre-filled with the selected text. **Open Jot** in the popup opens the full app, in the browser's side panel or a tab, for everything else.

Jot needs a Rhizome node with accounts enabled (`RHIZOME_ACCOUNTS_ENABLED=true`). It does not modify Rhizome.

**Run a Rhizome node?** [Set up Jot on your Rhizome node](#set-up-jot-on-your-rhizome-node) walks through it step by step. **Just want to use Jot?** Ask your node's admin for its address, or install the extension from the [Chrome Web Store](https://chromewebstore.google.com/detail/cgppdmabjdjdmfjbhkaiocdkagbjbodc) or [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/fourthought-jot/).

## Requirements

- Node 22 (see `.nvmrc`)
- Yarn 1 (`corepack enable` provides it)

```bash
yarn
```

## Builds

| Command | Output |
| --- | --- |
| `yarn build:pwa` | `dist/pwa` |
| `yarn build:chrome` | `dist/bex-chrome` |
| `yarn build:firefox` | `dist/bex-firefox` |
| `yarn build` | all three |

## Releases

Every change people will notice brings a changelog entry in `changelog/unreleased/`, which you write with the change (format and rules: `changelog/unreleased/README.md`). To release:

```bash
yarn changelog:unreleased   # preview, and list commits since the last release
yarn changelog:collect      # entries -> src/changelog.json and the version
yarn changelog:release      # commit, tag vX.Y.Z, fast-forward main
git push origin main vX.Y.Z # other nodes are offered the release once its tag is pushed
yarn deploy:pwa
yarn extension              # publish the extension at the same version
```

The PWA and the extension share `package.json`'s version. After an update, the app's What's new dialog lists the releases since the version the person last saw; Settings displays the running version and checks for a new one.

## Set up Jot on your Rhizome node

This guide is for people who already run a Rhizome node and want to offer Jot to the node's members. You copy each command into a terminal on the node's machine, as the same user who runs Rhizome. Setting up takes about 15 minutes. The [deployment reference](#deploying-the-pwa) below covers other setups in more detail.

When you finish, people open one address in a browser, log in with their Rhizome account, and can install Jot as an app on their phone or computer.

### 1. Check what you need

- **A Rhizome node** that opens at `http://127.0.0.1:4444` in a browser on the node's machine.
- **Node.js 22 or newer.** Run `node --version`. If it prints something older than `v22`, or nothing, install Node 22 from [nodejs.org](https://nodejs.org/en/download) (the "LTS" version).
- **Yarn**, which comes with Node: run `corepack enable` once.
- **Git**, to download Jot: run `git --version` to check.

### 2. Turn on accounts in Rhizome

Jot logs people in with Rhizome accounts. If people already log in to your node, skip to step 3.

In your Rhizome folder, stop Rhizome, then create the administrator account. The command asks for a name and a password:

```bash
uv run python -m rhizome.accounts create-admin
```

Start Rhizome again with accounts switched on, trusting Jot to pass along each visitor's address:

```bash
RHIZOME_ACCOUNTS_ENABLED=true RHIZOME_TRUSTED_PROXY_IPS=127.0.0.1 uv run rhizome
```

If you start Rhizome some other way, such as a service file, add those two settings there. Once Jot runs, add your node's members under **Admin → People** in Jot, or on Rhizome's own admin pages.

### 3. Download and build Jot

In your home folder:

```bash
git clone https://github.com/gruppler/FourThoughtJot.git
cd FourThoughtJot
yarn install
yarn build:pwa
```

The build takes a minute or two and ends with a line about `dist/pwa`.

### 4. Start Jot and try it

```bash
JOT_RHIZOME=http://127.0.0.1:4444 node deploy/serve.mjs
```

Open `http://127.0.0.1:4450` in a browser on the same machine and log in. If the page loads and you see your node's thoughts, Jot works. Stop it with Ctrl+C; step 6 keeps it running for good.

### 5. Let other people reach it

Jot needs an HTTPS address that other people can open. Pick one:

| Option | Who can open it | What you need |
| --- | --- | --- |
| **Tailscale** (easiest) | People you add to your Tailscale network, or anyone with Funnel | A free [Tailscale](https://tailscale.com/download) account, installed on the node |
| **Cloudflare Tunnel** | Anyone with the address | A domain name managed by Cloudflare |
| **A reverse proxy you already run** (Caddy, nginx, Traefik, Nginx Proxy Manager) | Anyone with the address | The proxy, and a domain name pointing at it |

**With Tailscale**, on the node:

```bash
tailscale serve --bg 4450
tailscale serve status
```

The second command prints the node's address, like `https://node.your-tailnet.ts.net`. People on your tailnet can open that address. To let anyone open it, run `tailscale funnel --bg 4450` as well.

**With Cloudflare Tunnel** or **your own proxy**, follow [Cloudflare Tunnel](#cloudflare-tunnel) or [A reverse proxy you already run](#a-reverse-proxy-you-already-run) below. Point the tunnel or proxy at `http://127.0.0.1:4450`.

### 6. Keep Jot running

`deploy/jot-node.service` starts Jot whenever the machine starts and restarts it after a failure. Copy it into place, then edit the copy:

```bash
mkdir -p ~/.config/systemd/user
cp deploy/jot-node.service ~/.config/systemd/user/jot.service
nano ~/.config/systemd/user/jot.service
```

In the copy:

- Set `JOT_PUBLIC_URL=` to the address from step 5, such as `JOT_PUBLIC_URL=https://node.your-tailnet.ts.net`.
- With Cloudflare Tunnel, set `JOT_TRUSTED_PROXY_IPS=127.0.0.1`.
- If you cloned Jot somewhere other than your home folder, fix `WorkingDirectory=`.

Save (Ctrl+O, Enter, Ctrl+X in nano) and start the service:

```bash
systemctl --user daemon-reload
systemctl --user enable --now jot.service
sudo loginctl enable-linger "$USER"
```

The last command keeps Jot running while you are logged out. To see whether Jot runs, use `systemctl --user status jot.service`; for its log, use `journalctl --user -u jot.service`.

### 7. Share it

Send people the address from step 5. On it they can:

- log in with the account you made for them;
- install Jot as an app: **Install** in Chrome's or Edge's address bar, or **Add to Home Screen** from the Share menu on an iPhone;
- add the browser extension from the [Chrome Web Store](https://chromewebstore.google.com/detail/cgppdmabjdjdmfjbhkaiocdkagbjbodc) or [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/fourthought-jot/), and enter the same address as its home node.

### Updating Jot

When a new version comes out, an administrator sees a badge on **Admin → Node**. Under **Jot**, choose **Update**: the page lists what is new, then Jot downloads the release, builds it, and tries it out while the running copy keeps working. This takes a few minutes. If anything fails, Jot stays as it was and the page says why. Nothing installs by itself.

The first version with this button has to be installed by hand, and so does any update the page says it cannot make:

```bash
cd ~/FourThoughtJot
git pull
yarn install
yarn build:pwa
systemctl --user restart jot.service
```

Update from the page needs Jot installed with Git as in step 3, on the `main` branch with no local changes, and run by `serve.mjs`. Under systemd, as in step 6, Jot restarts itself when its server changed; run any other way, the page says when to restart it. In Docker, see [Updating Jot in Docker](#updating-jot-in-docker).

Each open copy of Jot then shows that an update is ready, and **Settings → Check for updates** finds the new version too.

### When something goes wrong

- **The page does not load:** run `systemctl --user status jot.service`. If the status line shows `failed`, the log (`journalctl --user -u jot.service`) names the problem. For a missing build, run `yarn build:pwa` again.
- **"Bad Gateway: Rhizome is not answering":** Rhizome has stopped. Start it again.
- **Logging in fails with a 403:** the address in `JOT_PUBLIC_URL` does not match the one people open, or Rhizome was started without `RHIZOME_TRUSTED_PROXY_IPS=127.0.0.1`.
- **No Install button, or no notifications:** browsers offer these only over HTTPS. Use one of the options in step 5.

## Deploying the PWA

The PWA must be served from the same origin as the node's API. Rhizome rejects any write whose `Origin` header differs from the node's own origin, it sends no CORS headers, and its session cookie is `SameSite=Lax`. So one address serves both: `/api/*`, `/ws/*`, and `/.well-known/rhizome` go to Rhizome, and every other path serves `dist/pwa`. The PWA uses `window.location.origin` as its home node, so the PWA has no node setting.

Pick the setup that matches how people reach your node:

| How people reach the node | Setup |
| --- | --- |
| A tunnel: Tailscale, Cloudflare Tunnel, or similar | [One port with `serve.mjs`](#one-port-with-servemjs), then [Tailscale](#tailscale) or [Cloudflare Tunnel](#cloudflare-tunnel) |
| A reverse proxy you already run: Caddy, nginx, Traefik | [One port with `serve.mjs`](#one-port-with-servemjs), then [point your proxy at it](#a-reverse-proxy-you-already-run) |
| Docker | [Docker with a tunnel or your own proxy](#docker-with-a-tunnel-or-your-own-proxy), or [Docker Compose with Caddy](#docker-compose) |
| A new server with a domain name | [Caddy](#caddy) or [nginx](#nginx), which split the paths themselves |
| Only your home network | [Plain HTTP on a LAN](#plain-http-on-a-lan) |
| Nginx Proxy Manager | [Run as a user service](#run-as-a-user-service-nginx-proxy-manager) |

Browsers install the app, run its offline support, and show notifications only over HTTPS or on `localhost`. Every setup above except the LAN one gives you HTTPS.

### One port with `serve.mjs`

`deploy/serve.mjs` serves the build and, with `JOT_RHIZOME` set, forwards the node's paths to Rhizome, websockets included. A tunnel or proxy then needs a single rule pointing at one port. It needs Node 22 and no packages.

| Variable | Default | Meaning |
| --- | --- | --- |
| `JOT_HOST` | `127.0.0.1` | Address it accepts connections on |
| `JOT_PORT` | `4450` | Port it accepts connections on |
| `JOT_ROOT` | `dist/pwa` | The `yarn build:pwa` output |
| `JOT_RHIZOME` | unset | Rhizome's URL, for example `http://127.0.0.1:4444`. Unset, requests for the node's paths get a 404. |
| `JOT_APPS` | unset | Other Rhizome apps to serve under `/apps/<name>/`, as `name=url`, separated by commas. See [Health](#health-with-self-health). |
| `JOT_PUBLIC_URL` | unset | The address people open, for example `https://node.tailnet.ts.net`. Rhizome is told this scheme and host. |
| `JOT_NODE` | unset | Rhizome's URL, where a proxy sends Rhizome its paths and `JOT_RHIZOME` is unset. Used only to check who is an administrator, for updates. |
| `JOT_UPDATES` | `notify` | `off` stops the check for new releases every 6 hours. An administrator can still check. |
| `JOT_REPOSITORY` | Jot's own | In Docker, the Git repository updates come from, for a fork. |
| `JOT_TRUSTED_PROXY_IPS` | unset | Comma-separated addresses of a proxy or tunnel in front of `serve.mjs`. From these, `serve.mjs` accepts the rightmost `X-Forwarded-Proto`, `X-Forwarded-Host`, and `X-Forwarded-For` values. |

`serve.mjs` replaces every forwarded header a client sends with its own. Start Rhizome trusting `serve.mjs`:

```bash
yarn build:pwa
# in the Rhizome checkout, with the same HOME for both commands
uv run python -m rhizome.accounts create-admin   # once per node
RHIZOME_ACCOUNTS_ENABLED=true RHIZOME_TRUSTED_PROXY_IPS=127.0.0.1 uv run rhizome
# back in the Jot checkout
JOT_RHIZOME=http://127.0.0.1:4444 JOT_PUBLIC_URL=https://jot.example node deploy/serve.mjs
```

Behind a tunnel that terminates HTTPS, `serve.mjs` receives plain HTTP. Set `JOT_PUBLIC_URL`, or trust the tunnel with `JOT_TRUSTED_PROXY_IPS`, so Rhizome receives `https` as the scheme and accepts logins. Trust only a proxy that overwrites `X-Forwarded-For` with each visitor's address, or appends it. Without that trust, every visitor shares one login throttle.

To keep it running, use `deploy/jot-node.service` as in [step 6](#6-keep-jot-running) of the setup guide. `deploy/jot.service` is the Nginx Proxy Manager example further down.

### Health, with Self-Health

[Self-Health](https://github.com/speakerjohnash/self-health) keeps health notes and readings on your node, with agents that make sense of them. Where your node's address also serves it under `/apps/self-health/`, Jot shows a **Health** page to everyone signed in. With `serve.mjs`:

```bash
JOT_RHIZOME=http://127.0.0.1:4444 JOT_APPS=self-health=http://127.0.0.1:7777 node deploy/serve.mjs
```

`deploy/nginx.conf` and `deploy/Caddyfile` have the same rule commented out. Any other proxy must remove the `/apps/self-health` prefix, relay websockets, pass the browser's `Host` on, and overwrite the forwarded headers as [described below](#forwarded-headers-and-rhizome_trusted_proxy_ips).

Self-Health needs three things:

- **Accounts, the same ones.** Run it with accounts on and the same `HOME` as Rhizome, so one login works for both.
- **The node's own ledger.** That is its default. With a separate ledger, or one in CouchDB, health thoughts don't appear in Jot.
- **Over HTTPS, gunicorn with one worker and several threads,** trusting your proxy with `--forwarded-allow-ips=127.0.0.1`. Its development server doesn't read `X-Forwarded-Proto`, so it refuses every write over HTTPS. More than one worker loses track of runs, which each worker keeps in its own memory.

An administrator chooses the models for the Nurse, the Doctor, and the Specialist in Jot, under **Admin › Models**, beside Iris's. Self-Health keeps these choices, and any ChatGPT sign-in, apart from Iris's. For paid API models, set `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or both, in Self-Health's own environment.

### Tailscale

[Tailscale Serve](https://tailscale.com/kb/1312/serve) gives the node an HTTPS address inside your tailnet. [Funnel](https://tailscale.com/kb/1223/funnel) opens the same address to the internet.

```bash
JOT_RHIZOME=http://127.0.0.1:4444 JOT_PUBLIC_URL=https://node.tailnet.ts.net node deploy/serve.mjs
tailscale serve --bg 4450     # your tailnet only
tailscale funnel --bg 4450    # or: anyone with the address
```

Use the name `tailscale serve status` prints in `JOT_PUBLIC_URL`. Leave `JOT_TRUSTED_PROXY_IPS` unset: Tailscale's documentation does not say how Serve treats a client's `X-Forwarded-For`.

### Cloudflare Tunnel

[Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/) reaches the node without an open port. Create a tunnel in Cloudflare's dashboard, add a public hostname to the tunnel with service `http://localhost:4450`, and run the connector command the dashboard shows on the node. Then:

```bash
JOT_RHIZOME=http://127.0.0.1:4444 JOT_PUBLIC_URL=https://jot.example JOT_TRUSTED_PROXY_IPS=127.0.0.1 \
  node deploy/serve.mjs
```

Cloudflare appends each visitor's address to `X-Forwarded-For`, so trusting the connector on `127.0.0.1` keeps login throttling per visitor.

### A reverse proxy you already run

Point the whole site at `serve.mjs` and set `JOT_TRUSTED_PROXY_IPS` to the proxy's address (`127.0.0.1` on the same host). Each of these overwrites the forwarded headers a client sends. Caddy:

```caddy
jot.example {
	reverse_proxy 127.0.0.1:4450
}
```

nginx, inside a `server` block with TLS:

```nginx
location / {
    proxy_pass http://127.0.0.1:4450;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $http_connection;
    proxy_read_timeout 300s;
}
```

Traefik, in a file provider:

```yaml
http:
  routers:
    jot:
      rule: Host(`jot.example`)
      entryPoints: [websecure]
      tls:
        certResolver: letsencrypt
      service: jot
  services:
    jot:
      loadBalancer:
        servers:
          - url: http://127.0.0.1:4450
```

In Nginx Proxy Manager, add a proxy host for `127.0.0.1:4450` with Websockets Support on and no custom locations.

### Docker with a tunnel or your own proxy

`deploy/docker-compose.tunnel.yml` runs Jot, built from this repository by the root `Dockerfile`, next to Rhizome. Rhizome has no official image; set `RHIZOME_IMAGE` to your own build. Jot publishes `127.0.0.1:4450` on the host (`JOT_PUBLISH` changes that address), and Rhizome publishes nothing.

```bash
cd deploy
export RHIZOME_IMAGE=my-rhizome:latest JOT_PUBLIC_URL=https://jot.example
docker compose -f docker-compose.tunnel.yml run --rm rhizome python -m rhizome.accounts create-admin
docker compose -f docker-compose.tunnel.yml up -d --build
```

Point Tailscale or your proxy at `127.0.0.1:4450`. For Cloudflare Tunnel, set `TUNNEL_TOKEN` to the token from Cloudflare's dashboard, point the tunnel's public hostname at `http://jot:4450`, and add `--profile cloudflare` to the `up` command. Jot trusts forwarded headers from that connector alone.

#### Updating Jot in Docker

**Admin → Node → Update** works in Docker too. The container builds the release in its `/data` volume, tries it out, then restarts its server on the new version. The container itself is not replaced, and needs no access to Docker. Building takes a few minutes, 512 MB of memory, and 3 GB of free disk space, which the build gives back afterwards.

Keep `/data` in a volume, as the compose file does with `jot_data`. With plain `docker run`, add `-v jot_data:/data`. Without a volume, recreating the container goes back to the image's version.

An image from before this feature has to be rebuilt once by hand. Rebuild now and then as well, since only the image brings a newer Node and Alpine:

```bash
git pull
cd deploy
docker compose -f docker-compose.tunnel.yml up -d --build --pull always jot
```

The container runs whichever is newer, the image's version or the volume's. To go back to the image's version, remove the volume.

### Forwarded headers and `RHIZOME_TRUSTED_PROXY_IPS`

**Without this setting, every login fails with 403.**

Rhizome compares a write's `Origin` with the node URL it reconstructs from the `Host` header and the request scheme. Behind a proxy that terminates TLS, Rhizome receives plain HTTP: the browser sends `Origin: https://jot.example`, Rhizome computes `http://jot.example`, and refuses the request. The session cookie also gets its `Secure` flag only when Rhizome knows the client used HTTPS.

Three settings fix this, and the configs in `deploy/` already apply the first two:

1. The proxy sets `X-Forwarded-Proto` to the client's scheme and `X-Forwarded-Host` to the client's `Host` value, including any port. It must overwrite these headers, never append to client-supplied values.
2. The proxy also overwrites `X-Forwarded-For` with the connecting client's address. Rhizome keys its login throttle on the last `X-Forwarded-For` entry from a trusted proxy, so a client-supplied value would let an attacker evade the throttle. nginx needs `proxy_set_header X-Forwarded-For $remote_addr;`. Caddy does this by default, as long as its `trusted_proxies` option stays unset.
3. Start Rhizome with `RHIZOME_TRUSTED_PROXY_IPS` set to the address the proxy connects from, for example `RHIZOME_TRUSTED_PROXY_IPS=127.0.0.1` when the proxy and Rhizome share a host. Rhizome ignores forwarded headers from any other address.

Keep Rhizome itself private. Bind it to loopback (the default `RHIZOME_HOST=127.0.0.1`) or to a private network, and expose only the proxy.

### Caddy

`deploy/Caddyfile` reads three environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `JOT_SITE` | `localhost` | Site address. A public domain gets automatic HTTPS; `:8080` serves plain HTTP on port 8080. |
| `JOT_ROOT` | `/srv/jot` | Path to the `dist/pwa` build |
| `RHIZOME_UPSTREAM` | `127.0.0.1:4444` | Rhizome's `host:port` |

```bash
yarn build:pwa
# in the Rhizome checkout, with the same HOME for both commands
uv run python -m rhizome.accounts create-admin   # once per node
RHIZOME_ACCOUNTS_ENABLED=true RHIZOME_TRUSTED_PROXY_IPS=127.0.0.1 uv run rhizome
# back in the Jot checkout
JOT_SITE=jot.example JOT_ROOT="$PWD/dist/pwa" caddy run --config deploy/Caddyfile
```

The proxy section of the Caddyfile:

```caddy
handle /api/* {
	reverse_proxy {$RHIZOME_UPSTREAM:127.0.0.1:4444} {
		header_up X-Forwarded-Proto {scheme}
		header_up X-Forwarded-Host {hostport}
	}
}
```

### nginx

nginx does not substitute environment variables in its config, so edit `deploy/nginx.conf` directly: the `server` line in `upstream rhizome_upstream`, `server_name`, and `root`. The file includes a commented TLS example. Include `nginx.conf` from the `http` block, for example as `/etc/nginx/conf.d/jot.conf`.

```nginx
location /api/ {
    proxy_pass http://rhizome_upstream;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-Host $http_host;
    proxy_set_header X-Forwarded-For $remote_addr;
}
```

`$http_host` keeps the port from the client's request; `$host` drops it, which breaks the origin check on a non-default port.

### Docker Compose

`deploy/docker-compose.yml` runs Caddy and Rhizome. Rhizome has no official image; set `RHIZOME_IMAGE` to your own build. Only Caddy publishes ports. Caddy has a fixed address (`172.28.0.10`) on the compose network, and Rhizome's `RHIZOME_TRUSTED_PROXY_IPS` names that address. Rhizome's data is stored in the `rhizome_data` volume.

```bash
yarn build:pwa
cd deploy
export RHIZOME_IMAGE=my-rhizome:latest JOT_SITE=jot.example
docker compose run --rm rhizome python -m rhizome.accounts create-admin
docker compose up -d
```

### Plain HTTP on a LAN

For a node only your home network uses, serve everything on the LAN address:

```bash
JOT_HOST=0.0.0.0 JOT_RHIZOME=http://127.0.0.1:4444 node deploy/serve.mjs
```

Open `http://<the node's address>:4450`. Over plain HTTP, Jot works as an ordinary web app: browsers will not install it, run its offline support, or show its notifications. Rhizome's session cookie also travels unencrypted, so use this only on a network you trust.

### Run as a user service (Nginx Proxy Manager)

This setup serves `https://jot.example.com` from Nginx Proxy Manager (NPM) running in Docker, next to a Rhizome node that already runs as `rhizome.service` under gunicorn on `192.168.1.2:4444`. NPM sends `/api/` and `/.well-known/rhizome` straight to gunicorn and everything else to `jot.service`, which serves the PWA on `192.168.1.2:4450`.

`deploy/serve.mjs` is the static server. It needs Node 22 and no packages, and it reads `JOT_HOST` (default `127.0.0.1`), `JOT_PORT` (default `4450`), and `JOT_ROOT` (default `dist/pwa`). It falls back to `index.html` for app routes, responds with a 404 for a missing file that has an extension, and sends the same `Cache-Control` rules as the other configs. The server's other settings are under [One port with `serve.mjs`](#one-port-with-servemjs).

Here `serve.mjs` runs without `JOT_RHIZOME`, so it never proxies `/api`. gunicorn's `--forwarded-allow-ips 172.19.0.0/16` trusts `X-Forwarded-Proto` only from NPM's Docker network. A request relayed through `serve.mjs` would come from `192.168.1.2`, so Rhizome would read the scheme as plain http, reject every write's `Origin`, and set the session cookie without `Secure`. `serve.mjs` responds with a 404 for `/api/*` and `/.well-known/*`, so a missing NPM location fails loudly.

#### Install the unit

```bash
cp deploy/jot.service ~/.config/systemd/user/
systemctl --user daemon-reload
yarn deploy:pwa                  # builds the first release and starts the unit
systemctl --user enable jot.service
systemctl --user status jot.service
```

The unit's `ExecStart` names nvm's Node 22 binary on this machine. On another machine, use the path from `nvm which 22`. Like `rhizome.service`, it binds the LAN address NPM forwards to, so if that address changes, update `JOT_HOST` in the unit.

#### DNS

Add a record for `jot.example.com` pointing at the same public address as `rhizome.example.com`: either an `A` record with that IP, or a `CNAME` to `rhizome.example.com`.

#### NPM proxy host

Add a proxy host:

- **Details:** domain `jot.example.com`, scheme `http`, forward hostname `192.168.1.2`, forward port `4450`. Turn on Block Common Exploits. Keep Cache Assets switched off, because `serve.mjs` sets the caching headers. Websockets Support is not needed here, because the `/ws/` location below carries the chat's websocket.
- **SSL:** request a new Let's Encrypt certificate. Turn on Force SSL, HTTP/2 Support, and HSTS.
- **Custom locations:** add three, each with scheme `http`, forward hostname `192.168.1.2` and forward port `4444`:
  - location `/api/`
  - location `/ws/` (the chat's live run events, a websocket)
  - location `/.well-known/rhizome`

NPM's custom location template already sets the headers Rhizome needs, and overwrites any value the client sent: `Host $host`, `X-Forwarded-Proto $scheme`, and `X-Forwarded-For $remote_addr`. In each location's advanced field (the gear icon), add this line as well:

```nginx
proxy_set_header X-Forwarded-Host $host;
```

The `/ws/` location also needs the websocket upgrade headers. NPM's own Websockets Support switch sets them only for `location /`, so add these lines to the `/ws/` location's advanced field too:

```nginx
proxy_http_version 1.1;
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection "upgrade";
proxy_read_timeout 300s;
```

Without the `/ws/` location chat still works: the page polls the run's status instead, but Iris's steps are not visible while Iris works.

Rhizome ignores this header as long as `RHIZOME_TRUSTED_PROXY_IPS` is unset. The line makes sure that if you ever set it, Rhizome receives NPM's value and never the client's.

This setup needs no change to `rhizome.env`. gunicorn takes the https scheme from NPM, and Rhizome compares a write's `Origin` with `https://` plus the `Host` header NPM forwards, which is `https://jot.example.com`. The session cookie has no `Domain` attribute, so a login on `jot.example.com` is separate from a login on `rhizome.example.com`.

To check, open `https://jot.example.com`, log in, and stake a thought. A 403 from the login means the request reached Rhizome without NPM's headers.

#### Redeploy

```bash
git pull
yarn deploy:pwa
```

`yarn deploy:pwa` runs `deploy/deploy-pwa.sh`. It builds into `dist/pwa`, which nothing serves, copies the finished build to a new directory under `~/.local/share/jot`, points the `current` symlink at it with one rename, and restarts `jot.service`. A failed build leaves the live site untouched. The script keeps the three newest releases. To roll back, point `current` at an older one and restart the unit:

```bash
ln -sfn ~/.local/share/jot/<release> ~/.local/share/jot/current
systemctl --user restart jot.service
```

## Installing the extension

1. Install Jot from the Chrome Web Store or from Mozilla's add-on site (addons.mozilla.org). To try a local build instead, run `yarn build:chrome` or `yarn build:firefox`, then:
   - **Chrome:** open `chrome://extensions`, turn on Developer mode, choose **Load unpacked**, and select `dist/bex-chrome`.
   - **Firefox:** open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `dist/bex-firefox/manifest.json`. Firefox removes a temporary add-on when it restarts.
2. Open the extension's Options page and enter your home node URL, for example `https://jot.example.com`. Jot keeps only the origin.
3. Choose **Save**, then approve the browser's request for access to that node. If you decline, the **Grant access** button requests access again.
4. Log in on the Options page with your Rhizome account.

The popup stakes to the home node. It fills in the text selected on the page, unless a draft already has text. **Stake selection in Jot** in the page's context menu opens the popup the same way.

Nothing else about the page is staked unless you add it. **Add page link** puts the page's URL at the end of the thought, where you can still edit it; Rhizome has no separate field for a source. On a Jot thread at the home node's address, the popup adds that thought to the stake's references instead of offering the link.

## Releasing the extension

`yarn extension` builds both extensions, packages them, and makes them available
on the app's Settings page, which reads `/extension/extension.json`. With store
credentials it publishes them too.

```bash
yarn extension
```

- It publishes the version in `package.json`, which [a release](#releases) sets. Both stores refuse a version they already have; `--bump patch|minor|major|X.Y.Z` raises it for an update of the extension alone.
- `--dry-run` prints each step and changes nothing.
- `--no-build` packages the current `dist/bex-*` builds.
- `--skip-chrome` and `--skip-firefox` publish to one store only.

The packages go to `~/.local/share/jot/extension` (`JOT_EXTENSION_DIR`). The
script also copies them into the live release, and `yarn deploy:pwa` copies
them into each new one.

Credentials go in `deploy/extension.env`, which git ignores. Copy
`deploy/extension.env.example` to start. Without credentials, the script only
packages. Settings then offers a zip with steps to load it by hand.

### Going live

These steps are done once, by hand:

1. **Firefox.** Create API keys at <https://addons.mozilla.org/developers/addon/api/key/> and set `AMO_JWT_ISSUER` and `AMO_JWT_SECRET`.
   - Jot is listed on AMO (`AMO_CHANNEL=listed`): each release waits for Mozilla's review, and AMO serves its updates. Leave `JOT_PUBLIC_URL` empty. Set `FIREFOX_LISTING_URL` once the listing exists.
   - With `AMO_CHANNEL=unlisted`, Mozilla signs each release at once and Jot hosts the `.xpi` itself. Installed copies update from `JOT_PUBLIC_URL/extension/updates.json`, an address built into the signed add-on.
   - Each signing uploads the source, because the build is bundled.
   - The add-on's id is `jot@fourthought.invalid`, and `FIREFOX_ADDON_ID` sets another. The id cannot change after the first signing.
2. **Chrome.** Register at <https://chrome.google.com/webstore/devconsole> (a one-time fee). Upload the first `jot-chrome-X.Y.Z.zip` there by hand, and fill in the listing and privacy forms from `deploy/store/listing.md`, with the images in `deploy/store/`. Then set:
   - `CWS_EXTENSION_ID`, the item's id from the dashboard;
   - `CWS_PUBLISHER_ID`, from **Publisher > Settings** in the dashboard;
   - `CWS_SERVICE_ACCOUNT_KEY`, the path of a service account's JSON key. In a Google Cloud project, enable the Chrome Web Store API, create a service account (it needs no roles), and create a JSON key for it. Keep the key outside the repository, readable only by you. Then add the account's email address in the **Service account** section of the dashboard's **Publisher > Settings**, which takes one per publisher (<https://developer.chrome.com/docs/webstore/service-accounts>).

   `yarn extension --check-chrome` says whether these work, and changes nothing.
   Each later run uploads the new zip and submits it for review. Settings links
   to the listing.

## Development

```bash
yarn dev              # PWA dev server
yarn dev:bex          # extension dev build
```

The dev server proxies `/api` and `/.well-known/rhizome` to `RHIZOME_URL` (default `http://127.0.0.1:4444`), read from the environment or `.env` (see `.env-template`), and `/apps/self-health` to `SELF_HEALTH_URL`, when set. The proxy rewrites `Host` to the target and sets `Origin` to the target's origin, so the node's origin check passes. Run a local node with accounts enabled:

```bash
cd ../rhizome
uv sync
uv run python -m rhizome.accounts create-admin   # once per node
RHIZOME_ACCOUNTS_ENABLED=true uv run python -m rhizome.cognicist_server
```

Rhizome keeps its data in `$HOME/.rhizome`. For a throwaway node, set `HOME` to another directory and use that same `HOME` for both `create-admin` and the server; otherwise the server finds no administrator and refuses to start.

Other commands: `yarn lint`, `yarn format`.

Before changing the interface, read the [UI style guide](docs/ui-style-guide.md). The guide lists the rules for surfaces, layout, touch, motion, feedback, navigation, and copy, and why each exists.

## Testing

### Unit and component tests

```bash
yarn test
```

Vitest runs the suite with coverage over `src/`, `src-bex/`, and `src-pwa/`. The run fails below 100% lines, branches, functions, or statements.

### End-to-end tests

```bash
yarn e2e --project=pwa    # PWA against a real node
yarn e2e:chromium         # Chrome extension
yarn e2e:firefox          # Firefox extension smoke test
```

The end-to-end tests need a Rhizome checkout at `v0.1.8` with `uv sync` run. The checkout is found at `../rhizome`, or at the path in `RHIZOME_DIR`. Each run starts a throwaway node on a free port, with a temporary `HOME`, accounts enabled, and peering and auto-update off, then deletes the node and its `HOME`. The tests never touch `~/.rhizome`.

- Playwright needs Chromium: `npx playwright install chromium`.
- `yarn e2e:firefox` builds the Firefox extension and runs Firefox through `web-ext`, so the command needs a display. Use `xvfb-run -a yarn e2e:firefox` on a headless machine. `FIREFOX_BIN` overrides the default `/usr/bin/firefox`.
- The Health tests need a [Self-Health](https://github.com/speakerjohnash/self-health) checkout at `../self-health`, or at the path in `SELF_HEALTH_DIR`, and are skipped without one. It runs on Rhizome's Python, beside the throwaway node and under the same temporary `HOME`, so `~/.self-health` is never touched, and with a model key that doesn't work, so no agent answers.
- The Iris suggest and distill tests are skipped unless the node has a model key.

## How the extension passes Rhizome's origin check

Rhizome rejects every write, including login, whose `Origin` is not the node's own origin. An extension's requests carry `chrome-extension://…` or `moz-extension://…`, so without help every write gets a 403.

The extension's background script makes every request to the node; the popup and Options page relay their calls to the background script. The background keeps one `declarativeNetRequest` rule that sets `Origin` to the node origin. The rule's URL filter is anchored on the full node origin, port included, which excludes other ports and subdomains. In Chromium, the rule is further limited to requests the extension itself makes. The background reapplies the rule on install, on startup, when the node changes, and when host access is granted or revoked; without host access, the background removes the rule.

A spike on 2026-12-05 tested the approach against an unmodified node in Chromium 143 and Firefox 161. With the rule, login, stake, vote, and logout succeed, and the browser sends the session cookie. From the background script, Chromium sends `Sec-Fetch-Site: none` and Firefox sends `same-origin`, both of which Rhizome allows, so only `Origin` needs changing.

## Known limits

- Firefox match patterns cannot name a port, so host access in Firefox covers every port on the node's host.
- In Firefox, the origin rule matches requests to the node origin from any initiator. With a plain-HTTP node on a non-loopback address, a page served from another port of the same host could log you in to an account of its choosing (login CSRF). Prefer an HTTPS or `localhost` node.
- Background sync runs only while a Jot window is open. Otherwise queued items go out the next time Jot starts or comes back online.
- An open PWA switches to a new release only after all its windows close.
- Stakes queued in the outbox are sent without their Iris assessment.
- Rhizome has no idempotency key. Before resending a stake, the outbox searches for it on the node, but in rare cases a stake can be posted twice.

## License

See `LICENSE`.
