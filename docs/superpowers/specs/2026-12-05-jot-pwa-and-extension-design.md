# FourThought Jot: PWA and browser extension

Date: 2026-12-05
Status: Approved design, pending spec review

## Goal

FourThought Jot becomes a standalone client for a Rhizome node. It ships as two builds from one repository:

- **PWA**: the full client. Browse, read threads, reply, vote, reference, and stake thoughts, including multi-thought staking and Iris suggestions. It mirrors the basic FourThought features of Rhizome's own web UI with our own UX.
- **Browser extension**: a secondary surface for staking new thoughts quickly from any page. It links to the PWA for everything else.

Both builds talk to exactly one Rhizome node, the user's **home node**. Rhizome handles federation: peer and global thoughts are reached through the home node's API, never by contacting other nodes directly.

Rhizome is not modified. If a later feature needs a Rhizome change, it goes upstream as a separate PR.

## Success criteria

1. A member of a node with accounts enabled can log in, stay logged in across restarts, and log out in the PWA, the Chrome extension, and the Firefox extension.
2. Logins work from outside the node's local network when the node is reachable over HTTPS.
3. Every v1 feature in [Scope](#scope) works end to end against an unmodified Rhizome node.
4. Unit and component tests reach 100% line, branch, and function coverage on `src/` and `src-bex/`. CI enforces this.
5. Playwright end-to-end tests pass against a real Rhizome node for the PWA and the Chrome extension, plus a Firefox extension smoke test.

## Scope

### In v1

- Login, logout, session status
- Stake a single thought: type, domain, verity, valence, tier
- Iris suggest for a draft (`/api/fourthought/suggest`)
- Multi-thought staking: a manual list, and AI distillation of pasted text (`/api/fourthought/distill`)
- Browse feed with search and filters: type, domain, tier, speaker, mine or peers
- Thread view and replies (`reply_to`)
- References: attach to a stake, view a referenced thought (`/api/fourthought/reference`)
- Vote with verity and valence, and view vote summaries (`/api/fourthought/vote`, `/api/fourthought/votes`)
- Offline drafts, plus an outbox for stakes and votes queued while offline

### Out of v1

- Time range slider on the feed
- Iris assessment votes (`/api/fourthought/vote/iris`)
- Connecting to more than one node
- Node administration, speaker groups, network and peering settings
- Changes to Rhizome

## Background: Rhizome's auth model

These facts were confirmed against Rhizome `73979fb` and drive the architecture.

- **Login.** `POST /api/account/login` with `{ login_name, password }` sets an httponly `rhizome_session` cookie (`SameSite=Lax`, `Secure` when the request is HTTPS). The JSON response includes the account, its `access` flags, and `csrf_token`. It never returns the session token itself.
- **Session check.** `GET /api/account` returns `{ authenticated: false }`, or the same payload as login, including a fresh `csrf_token`.
- **Logout.** `POST /api/account/logout` clears the session.
- **CSRF.** Writes need an `X-Rhizome-CSRF` header that matches the session.
- **Origin check.** Every non-GET request is rejected with 403 `cross-origin operator requests are not allowed` when its `Origin` header differs from the node's own origin, or when `Sec-Fetch-Site` is `cross-site` or `same-site`. This applies to `/api/account/login` too.
- **Login throttling.** Repeated failed logins return 429.
- **No CORS.** Rhizome does not emit CORS headers.

### Why login is broken today

1. The extension's requests carry `Origin: chrome-extension://…` or `moz-extension://…`, so Rhizome rejects every write with a 403, including login.
2. `stores/main.js` only saves a login when `client.sessionToken` is set. Rhizome never returns a session token, so even a successful login is discarded.

### Spike result: extension header rule

A throwaway MV3 extension was tested on 2026-12-05 against an unmodified Rhizome node with accounts enabled. It used a `declarativeNetRequest` `modifyHeaders` rule scoped to the node.

| Header rule | Chromium 143 | Firefox 161 |
| --- | --- | --- |
| None | 403 on login, stake, vote, logout | 403 on all |
| Set `Origin` to the node origin | 200 on all; cookie sent | 200 on all; cookie sent |
| Remove `Origin` | 200 on all | 200 on all |

From the background context, Chromium sends `Sec-Fetch-Site: none` and Firefox sends `same-origin`. Rhizome allows both, so only `Origin` needs changing.

The spike did not test a remote HTTPS node, or Firefox without host permission already granted. The end-to-end suite covers the permission flow. An HTTPS check is part of [Manual verification](#manual-verification).

## Architecture

One Quasar app with two build modes:

- `quasar build -m pwa`
- `quasar build -m bex -T chrome|firefox`

Shared code lives in `src/`. Code that only runs in the extension lives in `src-bex/`.

```
src/
  services/rhizome/
    client.js        RhizomeClient: the only module that does network I/O
    errors.js        RhizomeError and status classification
    transport.js     fetch transport (PWA) and background-relay transport (extension)
  stores/
    session.js       home node, account, access flags, csrfToken
    feed.js          filters, cursor, entries
    thread.js        thread tree, vote summaries
    composer.js      draft, reply target, references, suggest, distill, multi-stake
    outbox.js        queued stakes and votes, flushing
    settings.js      theme, defaults (tier, domain)
  persistence/       IndexedDB (PWA) and storage.local (extension) adapters behind one interface
  components/        ThoughtCard, ThoughtComposer, VotePanel, ThreadTree,
                     ReferencePicker, FeedFilters, OutboxBadge, LoginForm
  pages/             Feed, Thread, Compose, Login, Settings, Popup, Options
  constants/fourthought.js   mirror of rhizome/fourthought_core.py
src-bex/
  background.js      API relay, origin rule management, context menu
  origin-rule.js     builds the declarativeNetRequest rule for the home node
deploy/
  Caddyfile, nginx.conf, docker-compose.yml
```

### PWA

The PWA must be served from the same origin as the node's API. The supported deployment is a reverse proxy: `/api/*` goes to Rhizome, and everything else is the static Jot build. That satisfies Rhizome's origin check, cookie, and CSRF rules with no workaround.

- The home node is `window.location.origin`. No node setting is shown.
- `deploy/` ships a Caddyfile and an nginx config for the proxy, plus an optional compose file with Jot, Caddy, and Rhizome.
- In development, Vite's `devServer.proxy` forwards `/api` to a local node configured by `RHIZOME_URL`.
- Browsers only install PWAs or run service workers over HTTPS or on `localhost`. Over plain HTTP on a LAN address, Jot still works as a normal web app, without offline support.

Routes (hash router in the extension, history router in the PWA):

| Route | Page |
| --- | --- |
| `/` | Feed |
| `/t/:id` | Thread, with optional `?peer=<peer_id>` |
| `/compose` | Composer; accepts `?text=`, `?ref=`, `?reply=`; also the Web Share Target |
| `/login` | Login, with `?next=` |
| `/settings` | Theme, defaults, outbox, logout |

### Extension

- **Popup** (`/popup`): the composer only, pre-filled with the selected text. It also has an Open Jot link to the PWA.
  - Rhizome's `references` accept only thought ids: local positive integers or portable `fourthought:stake:…` ids. Rhizome has no field for a source URL.
  - So the current page's URL and title are not sent in a stake. They show as a dismissible context chip above the composer.
  - If the page is itself a Jot thread URL (`<node>/t/<id>`), that id is added to `references`.
- **Options** (`/options`): home node URL, login and logout, default tier and domain.
- **Context menu**: Stake selection in Jot opens the popup composer pre-filled.
- **Background script**: performs every Rhizome request for the extension's pages. Popup and options call it through a message relay. Running requests from one context keeps header-rule and cookie behaviour the same across browsers.
- **Host permission**: `permissions.request` only works during a user gesture. In Firefox it must be called synchronously inside the click handler, before any `await`. A `runtime.sendMessage` hop never carries the gesture, so the background script cannot request permission.
  - The Options page requests `<node-origin>/*` itself, from the Save and Grant access click handlers, with `optional_host_permissions` in the manifest.
  - Only after that does Options tell the background about the node.
- **Origin rule**: the background script keeps its single dynamic `declarativeNetRequest` rule in sync with the saved node and the current host permission. The rule sets `Origin` to the node origin for `xmlhttprequest` and `other` requests to that origin.
  - The background re-applies the rule on install, on startup, when the node changes, and on `permissions.onAdded` and `onRemoved`.
  - While permission is missing, the background removes the rule, Options shows a Grant access button, and API calls fail with `kind: 'permission'`.
- **Manifest**:
  - permissions: `storage`, `contextMenus`, `activeTab`, `declarativeNetRequestWithHostAccess`
  - `optional_host_permissions`: `https://*/*`, `http://*/*`
  - The content script that runs on every page is removed. Selected text is read on demand with `scripting.executeScript` under `activeTab`, which adds the `scripting` permission.

## Data flow

### RhizomeClient

- Takes a transport and a CSRF provider. Each method maps to one endpoint:
  - `account`, `login`, `logout`
  - `list`, `thread`, `reference`, `votes`, `speakers`, `range`
  - `stake`, `vote`, `suggest`, `distill`
- Always sends `credentials: 'include'`. Adds `X-Rhizome-CSRF` on writes.
- Throws a `RhizomeError` with `{ kind, status, message, data }`, where `kind` is one of:

  | kind | When |
  | --- | --- |
  | `auth` | 401 |
  | `csrf` | 403 with `invalid CSRF token` or `Invalid CSRF token` |
  | `origin` | 403 with `cross-origin` in the message (extension misconfiguration) |
  | `forbidden` | other 403, including Rhizome's `StakePermissionRejected` |
  | `validation` | 400, including Rhizome's `StakeValidationRejected` |
  | `notFound` | 404 |
  | `rateLimited` | 429 |
  | `network` | fetch rejected or offline |
  | `permission` | extension lacks host permission |
  | `server` | 5xx and anything else |

- On a `csrf` error, it refreshes the session once through `GET /api/account` and retries the request one time.

### Stores

- **session**
  - State: `nodeUrl`, `account`, `access`, `csrfToken`, `status` (`unknown | anonymous | authenticated`).
  - `init()` calls `GET /api/account`.
  - `login()` and `logout()` update state.
  - Any `auth` error from another store calls `session.expire()`, which routes to `/login?next=…`.
  - Only `nodeUrl` and non-secret account display data are persisted. The session cookie stays with the browser.
- **feed**
  - Holds the filters and loads from `/list` with `include_reply_counts=1&include_origin=1&roots=1`.
  - Pages with `next_cursor`.
  - Entries are normalized by id.
  - Keeps the last loaded page for offline display.
- **thread**
  - Loads `/thread?id=…&include_origin=1`, passing `peer_id` when present.
  - Builds the tree from `reply_to`.
  - Loads `/votes` for each displayed node on demand.
- **composer**
  - Holds the draft (single or multi), reply target, references, and suggestion state.
  - Stakes call `/stake` with `{ thought, type, domain, verity, valence, tier, reply_to, references, iris_assessment_receipt }`.
  - For questions, the verity control is disabled and the stake sends `verity: 0.5`, which is Rhizome's full-uncertainty value for questions.
- **outbox**: see [Offline](#offline-drafts-and-outbox).

### Tiers

`private`, `local` and `global` all stake to the node. Rhizome stores private thoughts so that only their author can see them. The current behaviour, where private only logs to the console, is removed.

### Optimistic updates

- Votes update the vote summary immediately, then reconcile with the server's response.
- New stakes and replies are inserted at the top of the feed, or under their parent in the thread, with a pending state until the server answers.

## Offline drafts and outbox

- **Drafts**
  - Saved on change, debounced, through the persistence adapter: IndexedDB in the PWA and `storage.local` in the extension.
  - A draft survives closing the popup and reloading the app.
  - Cleared after a successful stake.
- **Outbox items**: `{ clientId, kind: 'stake' | 'vote', payload, queuedAt, attempts, lastError }`.
- **When items are queued**
  - Queued when the device is offline, or when the request fails with `kind: 'network'`.
  - Never queued for other kinds. Those are shown to the user.
- **Flushing**
  - Happens on the `online` event, on app start, and on a Background Sync event where supported (Chromium).
  - Items are sent one at a time, oldest first.
- **Duplicate check**
  - Rhizome has no idempotency key, so before re-sending a stake whose last attempt was a `network` error, the outbox queries `/list` with `q=<thought text>`, `speaker_id=<me>` and `after=<queuedAt>`.
  - If an exact text match exists, the item is marked sent without re-posting.
  - Votes are re-sent without a check, because Rhizome counts only each speaker's latest vote.
  - **Known v1 limitation**: the check can miss in rare cases, causing a double stake.
- **Errors during a flush**
  - `auth` pauses the outbox and routes to login. The queue is kept.
  - `csrf` gets one refresh and retry.
  - `validation`, `forbidden` and `notFound` move the item to a failed state for the user to edit or discard.
- **UI**
  - The outbox badge shows the count of queued and failed items.
  - The Settings outbox list allows retry and discard for each item.
- **Offline feed**
  - The service worker precaches the app shell.
  - When offline, the feed shows the last saved page as read-only, with a "may be out of date" notice.

## Error handling and UX

- **Auth**
  - `auth` errors route to `/login?next=<current>`, and successful login returns there.
  - In the extension popup, an `auth` error shows an inline login prompt that links to Options.
- **Errors**
  - `forbidden` when the account lacks the `stake` permission disables staking and voting, and explains why.
  - `rateLimited` on login shows Rhizome's message and disables Submit for 30 seconds.
  - `validation` messages are shown next to the related composer field when one can be identified, or above the composer otherwise.
  - `network` and `server` errors show a toast with Retry, or queue the item if it is outbox-eligible.
  - `origin` and `permission` show a "Grant access" call to action in the extension.
- **Polish**
  - One `ThoughtComposer` component shared by the PWA and the popup.
  - Ctrl or Cmd+Enter stakes.
  - Verity and valence sliders show the user's existing vote.
  - Cards show reply and vote counts.
  - Skeleton placeholders while loading.
  - Dark and light theme, following the existing toggle (right-click resets to auto).
  - Layouts are designed for phones first.

## Tooling changes

- **Node**: Node 22, set via `engines` and `.nvmrc`. Upgrade Quasar to the current 2.x release that supports it.
- **New dev dependencies**: `vitest`, `@vitest/coverage-v8`, `@vue/test-utils`, `happy-dom`, `msw`, `fake-indexeddb`, `@playwright/test`, `web-ext`.
- **Removals**: Discord `CLIENT_ID` from `.env-template`, the unused `vuedraggable` if nothing still needs it, and the old `src-bex/js/*` hooks.
- **Docs**: rewrite the README for both builds, the reverse proxy deployment, extension setup, and testing.

## Testing

### Unit and component tests (Vitest)

- Environment: `happy-dom`, with `msw` mocking Rhizome's endpoints, including 401, 403 CSRF, 403 origin, 403 forbidden, 429 and network-failure cases.
- `fake-indexeddb` stands in for IndexedDB, and a fake `chrome.*`/`browser.*` stands in for the extension APIs.
- Covered:
  - client and error classification
  - every store
  - outbox flushing, including the duplicate check
  - origin-rule builder
  - background message relay
  - persistence adapters
  - router guards
  - every component and page
- Coverage gate: 100% lines, branches, and functions for `src/**` and `src-bex/**`. Excluded: generated files, `boot/` wiring, and type declaration files.
- `yarn test` runs the suite with coverage. It fails below the threshold.

### End-to-end tests (Playwright)

- **Node fixture**: a script starts a throwaway Rhizome node from a pinned checkout.
  - It sets a temporary `HOME`, `RHIZOME_ACCOUNTS_ENABLED=true`, a free port, and turns off peering and auto-update.
  - It creates an admin and a member account.
- **PWA**: served by Vite with `/api` proxied to the fixture node. Scenarios:
  - login and logout
  - session persistence after reload
  - single stake in each tier
  - Iris suggest (skipped without a model key)
  - distill (skipped without a model key)
  - manual multi-stake
  - feed search and filters
  - thread view and reply
  - attach and open a reference
  - vote and see the summary update
  - go offline, stake, go online, and the outbox flushes exactly once
- **Chrome extension**: loaded into Playwright's Chromium. Scenarios:
  - set the home node
  - grant permission
  - login
  - stake the selected text, showing the page as context
  - logout
- **Firefox extension**: loaded through `web-ext run`. A smoke test covers login, stake, and vote.

### CI (GitHub Actions)

- **Job 1**: lint, unit tests with the coverage gate, `build -m pwa`, `build -m bex -T chrome`, `build -m bex -T firefox`.
- **Job 2**: check out Rhizome at a pinned commit, `uv sync`, run the Playwright end-to-end tests.

### Manual verification

Done before release, on the maintainer's real node over HTTPS from an outside network, in both browsers:
- extension login, stake, vote and logout
- PWA install and the offline outbox

## Risks

- **Browser policy changes.** Future Chrome or Firefox versions could forbid changing `Origin` through `declarativeNetRequest`. If so, the fix is an upstream Rhizome PR that allows configured extension origins. The end-to-end suite detects this regression.
- **Rhizome API drift.** Endpoints are not versioned. The end-to-end tests pin a Rhizome commit, and bumping that pin is a deliberate step.
- **Duplicate stakes from the outbox.** See the known limitation above. Rhizome support for an idempotency key would remove it.
