# FourThought Jot (fourthoughtjot)

A logging tool for the FourThought protocol — now a Quasar Vite + Pinia browser extension connected to Rhizome.

## Stack

- **Quasar 2.27 + Vite 5** (`@quasar/app-vite 2.1.0`), **Vue 3.4**, **Pinia 2**, **Vue Router 4**, **vue-i18n 9**
- **MV3** browser extension (chrome + firefox service_worker/scripts branching)
- **Node >=20** (Quasar 2.27 runs on 20; 2.28+ requires Node 22 — pin stays on 2.27 for Node 20 compat)
- FourThought client `src/services/fourthought.js` talks to Rhizome's `fourthought_blueprint` (`/api/fourthought/*`) via configurable origin with protocol (e.g. `https://rhizome.mypersonaldomain.us` or `http://127.0.0.1:4444`)

## Create `.env` file

```bash
cp .env-template .env
# edit .env — CLIENT_ID for Discord/bex if used, RHIZOME_URL optional default
```

## Install the dependencies

```bash
yarn
```

### Start the app in development mode (hot-code reloading, error reporting, etc.)

```bash
yarn dev              # SPA mode (for UI dev without BEX)
yarn dev -m bex -T chrome   # BEX dev
```

### Lint the files

```bash
yarn lint
```

### Format the files

```bash
yarn format
```

### Build the app for production

```bash
yarn build -m bex -T chrome   # -> dist/bex-chrome (MV3)
yarn build -m bex -T firefox  # -> dist/bex-firefox
```

### Connect to Rhizome (adjacent checkout)

1. Clone Rhizome adjacent to this repo:
   ```
   /Projects/rhizome
   /Projects/FourThoughtJot
   ```
2. Run Rhizome locally:
   ```bash
   cd ../rhizome
   uv sync --all-extras
   uv run python -m rhizome.cognicist_server  # -> http://127.0.0.1:4444
   # or with custom host/port:
   RHIZOME_PORT=4456 RHIZOME_NETWORK_PEER_ENABLED=false uv run python -m rhizome.cognicist_server
   ```
3. In FourThought Jot **Options** page, Add Server:
   - Name: `Rhizome Local`
   - Address: `http://127.0.0.1:4444` (or `https://rhizome.mypersonaldomain.us` for remote — protocol required, host_permissions allow `https://*/*` and `http://*/*`)
   - Type: `local` or `global`
   - Test connection — uses `GET /api/fourthought/range` probe.

4. In **Popup**, select Type / Thought / Verity / Valence, pick server, **Stake** — posts to `POST /api/fourthought/stake` via `src/services/fourthought.js` (`RhizomeClient`). Private tier stays local (no network).

**Storage contract:** Mirrors `rhizome/fourthought_core.py` (`ALLOWED_TYPES`, `ALLOWED_DOMAINS`, `ALLOWED_TIERS`) via `src/constants/fourthought.js`. Stake payload: `{ thought, type, domain, verity, valence, tier, reply_to, references, iris_assessment_receipt }`.

### Customize the configuration

See [Configuring quasar.config.js](https://quasar.dev/quasar-cli/quasar-conf-js) — now Vite-based (`quasar.config.js` ESM, `index.html` with `<!-- quasar:entry-point -->`).

### Migration notes

- Vuex -> Pinia (`src/stores/main.js`, `src/stores/index.js`)
- `quasar.conf.js` (webpack) -> `quasar.config.js` (Vite ESM)
- `src/index.template.html` -> `index.html` (root, Vite)
- BEX manifest v2 -> v3 (`src-bex/manifest.json` with `all`/`chrome`/`firefox` branching, `service_worker`, `host_permissions`, `options_ui`)
- BEX scripts modernized: `src-bex/background.js` + `src-bex/content-script.js` using `createBridge` from `#q-app/bex/*`
