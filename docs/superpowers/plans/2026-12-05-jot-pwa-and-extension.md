# Jot PWA and Browser Extension Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn FourThought Jot into a standalone Rhizome client. The PWA covers browse, thread, reply, vote, reference and stake. The MV3 extension does quick staking. Both log in to an unmodified Rhizome node.

**Architecture:** One Quasar app builds two modes: `pwa` and `bex`. Shared services, stores and components live in `src/`. `RhizomeClient` is the only network module. It runs over a fetch transport in the PWA and over a background-relay transport in the extension. The extension's background script holds the one `declarativeNetRequest` rule that sets `Origin` to the home node.

**Tech Stack:**
- Node 22
- App: Quasar 2 (`@quasar/app-vite` 2.x), Vue 3, Pinia, Vue Router 4, vue-i18n 9
- Unit and component tests: Vitest with v8 coverage, `@vue/test-utils`, `happy-dom`, `msw` 2, `fake-indexeddb`
- End-to-end tests: Playwright, `web-ext`

**Spec:** `docs/superpowers/specs/2026-12-05-jot-pwa-and-extension-design.md`. Read it before any task. The plan argues from the spec and does not repeat it.

## Global Constraints

- **Toolchain:**
  - Node `>=22`, set by `.nvmrc` = `22` and `engines.node` = `">=22"`.
  - Yarn 1 stays the package manager.
- **Rhizome:**
  - No Rhizome source changes.
  - The end-to-end tests pin the Rhizome commit to `73979fb`.
- **Network rules:**
  - Every request uses `credentials: 'include'`.
  - Writes (any non-GET) send `X-Rhizome-CSRF`.
  - The client never reads or stores the session token.
- **Persisted data:** only `nodeUrl`, account display data, settings, drafts, outbox items and the last feed page. Passwords and `csrf_token` are never persisted.
- **One home node per install.** No multi-server UI.
- **Tiers:** `private`, `local` and `global` all stake to the node.
- **Questions:** the verity control is disabled and the stake sends `verity: 0.5`.
- **Error kinds,** exactly: `auth`, `csrf`, `origin`, `forbidden`, `validation`, `notFound`, `rateLimited`, `network`, `permission`, `server`.
- **Coverage:** 100% lines, branches, functions and statements over `src/**` and `src-bex/**`, enforced by `yarn test`. Excluded: `src/boot/**`, `**/*.d.ts`, `src/i18n/**`, `src-pwa/register-service-worker.js` and `.quasar/**`.
- **Extension manifest:**
  - `permissions`: `["storage", "contextMenus", "activeTab", "scripting", "declarativeNetRequestWithHostAccess"]`
  - `optional_host_permissions`: `["https://*/*", "http://*/*"]`
  - No `content_scripts`.
- **Origin rule:**
  - One dynamic rule with `id: 1`.
  - Action: `modifyHeaders`, setting `origin` to the node origin.
  - Condition: `requestDomains: [<node hostname>]`, `urlFilter: '|<node origin>/'` (anchored on the full origin including the port, so other ports and subdomains never match), `resourceTypes: ["xmlhttprequest", "other"]`.
    - Chromium only: add `initiatorDomains: [chrome.runtime.id]`.
    - Firefox only: add `tabIds: [-1]` if Firefox's DNR supports it. It has no `initiatorDomains`, and every node request comes from the background script, never a tab.
  - Host permission pattern: `<origin>/*` in Chromium. In Firefox use `<scheme>://<hostname>/*` instead, because Firefox match patterns can't carry a port.
- **Client-side input limits:**
  - Distill text must be `<= 50000` characters.
  - Verity is clamped to `[0, 1]` and valence to `[-1, 1]` before sending.
- **Copy:** user-facing strings go through vue-i18n (`src/i18n/en-US/index.js`).
- **Code comments:** state durable facts about behaviour, with no history narration.

## Review Focus

1. **The session expires while a draft is open.** The draft is kept, login comes back to the same route, and the stake can be resent. Tests are added in Task 6 and Task 9.
2. **Rhizome rejects a stake as more than one claim** (400 from `validate_stake_sentence`). The composer shows the message inline, and the item is never queued in the outbox. Tests are added in Task 9 and Task 10.
3. **The outbox flush runs twice in one window** (an `online` event plus app start, or two quick `online` events). Each item is sent at most once. Tests are added in Task 10.
4. **The user types a home node URL with a path, a trailing slash, no scheme, or an unsupported scheme.** URLs are normalized to an origin, and `ftp:`/`javascript:` are rejected. Tests are added in Task 3 and Task 8.
5. **A reply or vote targets a peer thought** (an entry with `remote: true`, `peer_id`). `peer_id` is sent on `/thread`, `/votes`, `/vote` and `/stake`. Tests are added in Task 9 and Task 12.

---

### Task 1: Toolchain, test harness and coverage gate

**Files:**
- Modify: `package.json`, `quasar.config.js`, `.env-template`, `.eslintrc.js`, `.gitignore`
- Create: `.nvmrc`, `vitest.config.mjs`, `test/setup.js`, `test/fakes/webext.js`, `test/msw/server.js`, `test/msw/handlers.js`, `test/smoke.spec.js`

**Interfaces:**
- Produces:
  - `test/fakes/webext.js` exports `installWebExt(): FakeWebExt`. This fakes `chrome.*` and `browser.*` for `runtime` (`id`, `sendMessage`, `onMessage`, `onInstalled`), `storage.local` (`get`, `set`, `remove`), `permissions` (`contains`, `request`), `declarativeNetRequest` (`getDynamicRules`, `updateDynamicRules`), `contextMenus` (`create`, `onClicked`), `action.openPopup`, `scripting.executeScript` and `tabs.query`/`create`. Every method is a `vi.fn` with in-memory state, inspectable as `fake.state`.
  - `test/msw/server.js` exports `server` (`setupServer`) and `NODE = 'http://node.test'`.
  - `test/msw/handlers.js` exports `rhizome(overrides?)`, which returns default handlers for every endpoint in the client task (Task 3), backed by an in-memory fake node: accounts, entries and votes.
- Scripts:
  - `test`: `vitest run --coverage`
  - `test:watch`: `vitest`
  - `e2e`: `playwright test`
  - `dev`: `quasar dev -m pwa`
  - `dev:bex`: `quasar dev -m bex`
  - `build`: `yarn build:pwa && yarn build:chrome && yarn build:firefox`
  - `build:pwa`: `quasar build -m pwa`
  - `build:chrome`: `quasar build -m bex -T chrome`
  - `build:firefox`: `quasar build -m bex -T firefox`

- [ ] **Step 1: Switch to Node 22 and upgrade Quasar.** Write `.nvmrc`, set `engines.node` to `>=22`, and upgrade `quasar` and `@quasar/app-vite` to the latest 2.x releases. Use ExternalScout to fetch the current Quasar app-vite 2 and Vitest docs, and match these config files to them.
- [ ] **Step 2: Add the test tooling.** Add the dev dependencies: `vitest`, `@vitest/coverage-v8`, `@vue/test-utils`, `happy-dom`, `msw`, `fake-indexeddb`, `@quasar/quasar-app-extension-testing-unit-vitest` (for `installQuasarPlugin`), `@playwright/test` and `web-ext`.
  - Remove `vuedraggable`, after `grep` confirms it has no imports.
  - Remove `CLIENT_ID` from `.env-template` and keep `RHIZOME_URL`.
  - Add `/coverage`, `/test-results` and `/playwright-report` to `.gitignore`.
- [ ] **Step 3: Write `vitest.config.mjs`.** Use `@vitejs/plugin-vue` and `quasar({ sassVariables: 'src/css/quasar.variables.scss' })` from `@quasar/vite-plugin`, with the aliases from `jsconfig.json`. Settings:
  - `environment: 'happy-dom'`
  - `setupFiles: ['test/setup.js']`
  - Coverage `provider: 'v8'`, with `include` and `exclude` and `thresholds: { 100: true }` as in Global Constraints

  `test/setup.js` does three things:
  - imports `fake-indexeddb/auto`
  - starts `server` with `onUnhandledRequest: 'error'`
  - resets handlers, the fake web extension and Pinia after each test
- [ ] **Step 4: Write `test/smoke.spec.js`.**
  - Assert that `fetch(NODE + '/api/account')` resolves to `{ authenticated: false }`.
  - Assert that `installWebExt().storage.local.set({a:1})` then `get('a')` returns `{a:1}`.
- [ ] **Step 5: Check the toolchain.** Run `nvm use 22 && yarn && yarn test`. Expected: the smoke tests pass, and coverage reports nothing below threshold, since no source files are included yet.
- [ ] **Step 6: Check the existing app still builds.** Run `yarn lint && quasar build -m bex -T chrome`. Expected: no errors.
- [ ] **Step 7: Commit:** `chore: Node 22, Quasar upgrade, Vitest harness with 100% coverage gate`

### Task 2: Error classification and fetch transport

**Files:**
- Create: `src/services/rhizome/errors.js`, `src/services/rhizome/transport.js`
- Test: `test/services/errors.spec.js`, `test/services/transport.spec.js`

**Interfaces:**
- Produces:
  - `class RhizomeError extends Error { kind; status; message; data }`
  - `classify(status: number, data: any): RhizomeError['kind']`
  - `fetchTransport(base: string): Transport`, where `Transport = (req: { method, path, query?, body?, headers? }) => Promise<{ status: number, data: any }>`. A transport never throws on HTTP status. It throws `RhizomeError('network')` only when `fetch` rejects or `navigator.onLine === false`.

- [ ] **Step 1: Write the failing tests.** `classify` uses this table:

  | Input | Kind |
  | --- | --- |
  | `(401, {})` | `auth` |
  | `(403, {error:'invalid CSRF token'})` | `csrf` |
  | `(403, {error:'Invalid CSRF token'})` | `csrf` |
  | `(403, {error:'cross-origin operator requests are not allowed'})` | `origin` |
  | `(403, {error:'staking is not enabled for this account'})` | `forbidden` |
  | `(400, …)` | `validation` |
  | `(404, …)` | `notFound` |
  | `(429, …)` | `rateLimited` |
  | `(500, …)` | `server` |
  | `(502, null)` | `server` |
  | `(418, …)` | `server` |

  `fetchTransport` tests:
  - builds `base + path + ?query`, skipping keys that are null, undefined or empty strings
  - sends `credentials:'include'` and a JSON body
  - parses a non-JSON body as `{ raw }`
  - maps a rejected `fetch` to `kind:'network'`
  - with `navigator.onLine` false, does not call `fetch`
- [ ] **Step 2: Confirm they fail.** Run `yarn vitest run test/services`. Expected: FAIL, because the modules don't exist yet.
- [ ] **Step 3: Implement both modules.**
- [ ] **Step 4: Confirm they pass.** Run `yarn vitest run test/services`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat: Rhizome error classification and fetch transport`

### Task 3: RhizomeClient

**Files:**
- Create: `src/services/rhizome/client.js`, `src/services/rhizome/node-url.js`
- Test: `test/services/client.spec.js`, `test/services/node-url.spec.js`

**Interfaces:**
- Consumes: `Transport`, `RhizomeError` (Task 2).
- Produces:
  - `normalizeNodeUrl(input: string): string | null`. Returns the `URL.origin`. It prefixes `https://` when there's no scheme, keeps an explicit `http://`, and returns `null` for any other scheme or for unparsable input.
  - `createClient({ transport, getCsrf: () => string|null, refreshCsrf: () => Promise<string|null> }): RhizomeClient`. Methods return the parsed `data`, or throw `RhizomeError`:
    - `account()` → `GET /api/account`
    - `login(login_name, password)` → `POST /api/account/login`
    - `logout()` → `POST /api/account/logout` with body `{}`
    - `list(query)` → `GET /api/fourthought/list`. Always sets `include_reply_counts=1` and `include_origin=1`.
    - `thread(id, peer_id?)` → `GET /api/fourthought/thread`, with `include_origin=1`
    - `reference(id, peer_id?)` → `GET /api/fourthought/reference`
    - `votes(id, peer_id?)` → `GET /api/fourthought/votes`
    - `speakers()` → `GET /api/fourthought/speakers`
    - `peers()` → `GET /api/rhizome/v1/peers`
    - `peerSearch(node_id, query)` → `GET /api/rhizome/v1/peers/:node_id/search`
    - `stake(payload)` → `POST /api/fourthought/stake`
    - `vote({ id, verity, valence, peer_id? })` → `POST /api/fourthought/vote`
    - `suggest({ thought, tier, provided_type? })` → `POST /api/fourthought/suggest`
    - `distill({ text, tier })` → `POST /api/fourthought/distill`

- [ ] **Step 1: Write the failing `node-url` tests.**

  | Input | Result |
  | --- | --- |
  | `'node.example.com/path/'` | `'https://node.example.com'` |
  | `'http://127.0.0.1:4444/'` | `'http://127.0.0.1:4444'` |
  | `' HTTPS://A.b '` | `'https://a.b'` |
  | `'ftp://x'` | `null` |
  | `'javascript:alert(1)'` | `null` |
  | `''` | `null` |
  | `'http://'` | `null` |
- [ ] **Step 2: Write the failing client tests,** against `rhizome()` msw handlers.
  - Each method hits its path and method.
  - Writes carry the `X-Rhizome-CSRF` value from `getCsrf()`. GETs never do.
  - A `csrf` error calls `refreshCsrf` once and retries once with the new token. A second `csrf` throws.
  - Any `status >= 400` throws a `RhizomeError` of the classified kind, with `data.error` as its message.
  - `vote` clamps `verity` to 1.2 → 1 and `valence` to -3 → -1.
  - `distill` with 50001 characters throws `validation` without calling the transport.
- [ ] **Step 3: Confirm they fail.** Run `yarn vitest run test/services`. Expected: FAIL.
- [ ] **Step 4: Implement `node-url.js` and `client.js`.**
- [ ] **Step 5: Confirm they pass.** Run `yarn vitest run test/services`. Expected: PASS at 100% coverage for `src/services/**`.
- [ ] **Step 6: Commit:** `feat: RhizomeClient covering account, list, thread, votes, stake, suggest, distill`

### Task 4: Persistence adapters

**Files:**
- Create: `src/persistence/index.js`, `src/persistence/idb.js`, `src/persistence/webext.js`
- Test: `test/persistence/*.spec.js`

**Interfaces:**
- Produces:
  - `type KV = { get(key): Promise<any>, set(key, value): Promise<void>, remove(key): Promise<void> }`
  - `idbKV(dbName = 'jot'): KV`, with one object store `kv`
  - `webextKV(): KV`, over `storage.local`
  - `getKV(): KV`, which returns `webextKV()` when `process.env.MODE === 'bex'` and `idbKV()` otherwise, memoized
  - Keys used by later tasks: `session.nodeUrl`, `session.account`, `settings`, `draft`, `outbox`, `feed.lastPage`

- [ ] **Step 1: Write the failing tests.** Each adapter:
  - round-trips objects
  - `get` of a missing key resolves to `undefined`
  - `remove` deletes the key

  Also: `getKV` picks by `MODE` and returns the same instance on a second call.
- [ ] **Step 2: Confirm they fail.** Run `yarn vitest run test/persistence`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Confirm they pass.** Run `yarn vitest run test/persistence`. Expected: PASS.
- [ ] **Step 5: Commit:** `feat: IndexedDB and storage.local persistence adapters`

### Task 5: Extension background, origin rule and relay transport

**Files:**
- Create: `src-bex/origin-rule.js`, `src-bex/relay.js`, `src/services/rhizome/relay-transport.js`
- Modify: `src-bex/background.js` (rewrite), `src-bex/manifest.json`
- Delete: `src-bex/content-script.js`, `src-bex/js/`, `src-bex/css/`, `src-bex/assets/content.css`
- Test: `test/bex/origin-rule.spec.js`, `test/bex/relay.spec.js`, `test/bex/background.spec.js`, `test/services/relay-transport.spec.js`

**Interfaces:**
- Consumes: `fetchTransport`, `normalizeNodeUrl`, `getKV`.
- Produces:
  - `buildOriginRule(nodeOrigin: string, { extensionId?: string }): DNRRule`
  - `applyOriginRule(api, nodeOrigin | null): Promise<void>`. Removes every existing dynamic rule. When the origin is non-null, adds the built rule.
  - `hasNodePermission(api, nodeOrigin): Promise<boolean>`
  - `requestNodePermission(api, nodeOrigin): Promise<boolean>`
  - Relay messages are `{ type: 'rhizome', req }`, answered with `{ ok: true, res } | { ok: false, error: { kind, status, message, data } }`.
  - Other messages:
    - `{ type: 'node.set', nodeUrl }` → `{ ok, granted }`
    - `{ type: 'selection.get' }` → `{ text, url, title }`
  - `relayTransport(api): Transport`. Sends `rhizome` messages and rethrows `error` as a `RhizomeError`. With no saved node, it throws `RhizomeError('permission')`. When `hasNodePermission` is false, the background answers `kind: 'permission'`.
  - The context menu item has id `jot-stake-selection` and title `Stake selection in Jot`. Clicking it stores `{ text, url, title }` under KV key `popup.prefill`, then calls `action.openPopup()`.

- [ ] **Step 1: Write the failing tests.**
  - `buildOriginRule('https://node.example.com', {extensionId:'abc'})` deep-equals the rule in Global Constraints, including `initiatorDomains:['abc']`. Without `extensionId`, it has no `initiatorDomains` key.
  - `applyOriginRule` with a fake that already holds rules `[3, 7]` calls `updateDynamicRules({ removeRuleIds:[3,7], addRules:[rule] })`. With `null`, `addRules` is `[]`.
  - The relay forwards `req` to `fetchTransport(savedNode)` and serializes errors.
  - `node.set`:
    - with an invalid URL, answers `{ok:false}`
    - with a valid one, saves `session.nodeUrl`, requests permission and applies the rule
    - when permission is denied, saves the node and answers `granted:false`
  - `onInstalled` registers the context menu. On startup, the rule is re-applied for the saved node.
  - `selection.get` calls `scripting.executeScript` on the active tab and returns `window.getSelection().toString()` together with the tab's URL and title.
  - Manifest test: the JSON has exactly the `permissions`, `optional_host_permissions` and `content_scripts` from Global Constraints.
- [ ] **Step 2: Confirm they fail.** Run `yarn vitest run test/bex test/services/relay-transport.spec.js`. Expected: FAIL.
- [ ] **Step 3: Implement the background and transport.** `background.js` wires the listeners only. The logic lives in `origin-rule.js` and `relay.js`, so it can be tested with the fake.
  - Detect Chromium with `typeof browser === 'undefined'`.
  - Remove the Quasar `createBridge` usage. Plain `runtime` messaging is enough.
- [ ] **Step 4: Confirm they pass.** Run the same tests. Expected: PASS.
- [ ] **Step 5: Check the extension builds.** Run `yarn build:chrome && yarn build:firefox`. Expected: both build, and `dist/bex-*/manifest.json` contains no `content_scripts`.
- [ ] **Step 6: Commit:** `feat(bex): background relay with node-scoped Origin rule and on-demand selection`

### Task 6: Session store, router and login

**Files:**
- Create: `src/stores/session.js`, `src/services/rhizome/index.js`, `src/components/LoginForm.vue`, `src/pages/LoginPage.vue`
- Modify: `src/router/routes.js`, `src/router/index.js`, `src/App.vue`, `src/boot/pinia.js`
- Test: `test/stores/session.spec.js`, `test/router/guards.spec.js`, `test/components/LoginForm.spec.js`

**Interfaces:**
- Consumes: `createClient`, `fetchTransport`, `relayTransport`, `getKV`.
- Produces:
  - `useRhizome(): RhizomeClient` (`src/services/rhizome/index.js`). A singleton. In `bex` mode it uses `relayTransport(chrome|browser)`, otherwise `fetchTransport(window.location.origin)`. `getCsrf` and `refreshCsrf` are bound to the session store.
  - `useSessionStore` has:
    - state: `{ nodeUrl, account, access, csrfToken, status: 'unknown'|'anonymous'|'authenticated' }`
    - getters: `canStake` (`access.stake === true`), `displayName`
    - actions: `init()`, `login(name, pw)`, `logout()`, `expire()`, `refreshCsrf(): Promise<string|null>`, `setNode(url)` (bex only; sends `node.set`)
  - Route meta: `{ auth: true }` on routes that need a session.
  - Guard: when `status === 'anonymous'`, redirect to `/login?next=<fullPath>`.
  - Router mode: `process.env.MODE === 'bex'` → hash, otherwise history.
  - The routes table from the spec is registered with lazy page components. Pages that don't exist yet are placeholders, and later tasks replace them:
    - `FeedPage`, `ThreadPage`, `ComposePage`, `LoginPage`, `SettingsPage` (all `src/pages/`)
    - `PopupPage` and `OptionsPage`, under `/popup` and `/options`

- [ ] **Step 1: Write the failing store tests.**
  - `init` with an authenticated `/api/account` sets the account, access and `csrfToken`, and the status `authenticated`. With `{authenticated:false}`, the status is `anonymous`.
  - `login`:
    - success sets the state and persists `session.account` but never the csrf token. Assert the KV holds no key containing `csrf`.
    - a 401 throws `auth` and leaves the status `anonymous`
    - a 429 throws `rateLimited`
  - `logout` clears the state even when the request fails with `network`.
  - `expire()` sets the status `anonymous`.
  - `refreshCsrf` calls `account()` and returns the new token.
- [ ] **Step 2: Write the failing guard and component tests.**
  - The guard redirects `/t/5?peer=x` to `/login?next=%2Ft%2F5%3Fpeer%3Dx` when anonymous. It lets the route through when authenticated.
  - After a successful login, `LoginPage` pushes `next`, or `/` when `next` is missing.
  - `LoginForm` shows Rhizome's error text on 401. On 429, it disables submit for 30 seconds (use fake timers).
  - Review Focus 1: with a draft saved in KV `draft`, an `auth` error followed by login leaves `draft` unchanged.
- [ ] **Step 3: Confirm they fail.** Run `yarn vitest run test/stores/session.spec.js test/router test/components/LoginForm.spec.js`. Expected: FAIL.
- [ ] **Step 4: Implement.** `App.vue` calls `session.init()` before mounting the router view and shows a full-page spinner while the status is `unknown`.
- [ ] **Step 5: Confirm they pass.** Run the same tests. Expected: PASS.
- [ ] **Step 6: Commit:** `feat: cookie-based session store, auth guard and login page`

### Task 7: Settings store and Settings page

**Files:**
- Create: `src/stores/settings.js`, `src/pages/SettingsPage.vue`
- Modify: `src/App.vue` (theme wiring moves here from `stores/main`)
- Test: `test/stores/settings.spec.js`, `test/pages/SettingsPage.spec.js`

**Interfaces:**
- Produces: `useSettingsStore` has:
  - state: `{ dark: 'auto'|true|false, defaultTier: 'local', defaultDomain: 'cognicism' }`, persisted under KV `settings`
  - actions: `load()`, `setDark(mode|null)` (`null` → `'auto'`), `setDefaults({tier?, domain?})`

  `SettingsPage` holds the theme toggle (right-click resets to auto), the default tier and domain, account info, Log out, and an `<OutboxList>` slot that Task 10 fills in.

- [ ] **Step 1: Write the failing tests.**
  - Settings load and persist.
  - `setDark(null)` stores `'auto'`.
  - `defaultTier` is rejected when it isn't in `ALLOWED_TIERS`.
  - The page's Log out calls `session.logout` and routes to `/login`.
  - Right-click on the theme toggle calls `setDark(null)`.
- [ ] **Step 2: Confirm they fail.** Run the new tests. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Confirm they pass.** Run the new tests. Expected: PASS.
- [ ] **Step 5: Commit:** `feat: settings store and settings page`

### Task 8: Extension Options page

**Files:**
- Create: `src/pages/OptionsPage.vue`
- Modify: `src-bex/relay.js` (add `node.status`)
- Delete: `src/pages/Options.vue`
- Test: `test/pages/OptionsPage.spec.js`, `test/bex/relay.spec.js` (`node.status` cases)

**Interfaces:**
- Consumes: `useSessionStore` (`setNode`, `login`, `logout`), `LoginForm`, `normalizeNodeUrl`, and `requestNodePermission(api, origin)` from `src/services/rhizome/node-permission.js`, which Task 5's fix round created. It is the only caller of `permissions.request`.
  - The node status comes from a `{type:'node.status'}` message. Add that message to the relay: it answers `{ nodeUrl, granted }`.
  - **User gesture (binding).** In the Save and Grant access click handlers, the first async call is `requestNodePermission(api, origin)`, called synchronously with no `await` before it. `origin` comes from the synchronous `normalizeNodeUrl(input)`. Only then does the handler send `node.set`, or `node.status` to refresh. `session.setNode(url)` must not request permission itself.
- Layout, top to bottom:
  1. Home node field
  2. Save
  3. Grant access, shown when `granted === false`
  4. `LoginForm`, or the account summary with Log out
  5. Default tier and domain

- [ ] **Step 1: Write the failing tests.**
  - Review Focus 4: typing `node.example.com/x/` and pressing Save shows `https://node.example.com` as the saved node. `ftp://x` shows the validation text `Must be a valid http:// or https:// address` and sends no message.
  - Denied permission shows Grant access. Clicking it calls `permissions.request` before anything is awaited: assert the order with a spy that records the call against the first `await` of the handler. Then it sends `node.set`.
  - With access granted, the login form is shown. After login, the account summary is shown.
  - An `origin` error from login shows Grant access.
- [ ] **Step 2: Confirm they fail.** Run `yarn vitest run test/pages/OptionsPage.spec.js`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add the new i18n strings.
- [ ] **Step 4: Confirm they pass.** Run the same test. Expected: PASS.
- [ ] **Step 5: Commit:** `feat(bex): options page with home node, access grant and login`

### Task 9: Composer store, ThoughtComposer, Compose page and Popup

**Files:**
- Create: `src/stores/composer.js`, `src/components/ThoughtComposer.vue`, `src/components/ThoughtSliders.vue`, `src/components/ReferencePicker.vue`, `src/components/MultiStakeEditor.vue`, `src/pages/ComposePage.vue`, `src/pages/PopupPage.vue`
- Delete: `src/pages/Popup.vue`
- Test: `test/stores/composer.spec.js`, `test/components/ThoughtComposer.spec.js`, `test/components/MultiStakeEditor.spec.js`, `test/components/ReferencePicker.spec.js`, `test/pages/ComposePage.spec.js`, `test/pages/PopupPage.spec.js`

**Interfaces:**
- Consumes: `useRhizome`, `useSessionStore`, `useSettingsStore`, `getKV`, and the constants in `src/constants/fourthought.js`.
- Produces:
  - `useComposerStore` state:
    - `draft: { thought, type, domain, verity, valence, tier, reply_to, peer_id, references: Array<{ id, peer_id?, preview? }>, iris_assessment_receipt }`
    - `mode: 'single'|'multi'`
    - `multi: Draft[]`
    - `suggesting`, `distilling`, `staking`, `fieldErrors: { thought?: string, form?: string }`
  - Actions:
    - `load()`
    - `update(patch)`, debounced (500 ms) into KV `draft`
    - `reset()`
    - `setReplyTarget(entry)`
    - `addReference(ref)` and `removeReference(id)`
    - `suggest()`: sends `tier` and `provided_type`, then applies `type`, `domain`, `verity`, `valence` and `iris_assessment_receipt`
    - `distill(text)`: fills `multi`
    - `stakeOne(draft?)`: returns the created entry, or `{ queued: true }` when outbox-eligible
    - `stakeMulti()`: stakes the rows in order, removes each row once it succeeds, and stops at the first error, which it reports in that row
  - `stakePayload(draft): object`, exported pure. It maps the draft to the `/stake` body from the spec:
    - verity is `0.5` when `type === 'question'`
    - valence and verity are clamped
    - `peer_id` is included only when set
    - an empty receipt is dropped
  - `ThoughtComposer` props: `{ compact?: boolean }`. Events: `staked(entry)`. Ctrl or Cmd+Enter calls `stakeOne`.
  - `ComposePage` reads `?text`, `?ref` and `?reply` into the draft on mount.
  - `PopupPage` reads KV `popup.prefill`, or else sends `selection.get`. It puts the text into the draft, and shows the page `{ url, title }` as a context chip that is never sent. It has an Open Jot link to `<nodeUrl>/compose`. A page URL of the form `<nodeUrl>/t/<id>` adds `{ id }` to `references`.

- [ ] **Step 1: Write the failing store tests.**
  - `stakePayload`: a question gets verity 0.5; verity 1.4 becomes 1; `peer_id` is omitted when null; `references` is mapped to ids.
  - `update` persists after 500 ms (fake timers).
  - `stakeOne` success resets the draft and clears KV `draft`.
  - Review Focus 2: a 400 with `{error:'Stake one claim at a time'}` sets `fieldErrors.thought` to that message, keeps the draft, and does not call the outbox.
  - A 403 `forbidden` sets `fieldErrors.form`.
  - Review Focus 1: an `auth` error keeps the draft and calls `session.expire()`.
  - Review Focus 5: a reply to `{ id:'fourthought:stake:abc', remote:true, peer_id:'rhizome:peer' }` sends `reply_to` and `peer_id`.
  - `suggest` applies the response fields.
  - `distill` fills `multi` with the returned drafts.
  - `stakeMulti` stops at the first failing row and marks its error.
- [ ] **Step 2: Write the failing component and page tests.**
  - A question disables the verity slider.
  - Ctrl+Enter emits `staked`.
  - The stake button is disabled when `canStake` is false, with the explanatory text shown.
  - `ReferencePicker` adds by pasted id or URL, and resolves a preview through `client.reference`. A 404 shows `Reference unavailable` and the reference is still kept.
  - `MultiStakeEditor` adds, edits and removes rows.
  - `ComposePage` prefills from the query.
  - `PopupPage` prefills from `popup.prefill`, otherwise from `selection.get`, and removes `popup.prefill` after reading it.
- [ ] **Step 3: Confirm they fail.** Run `yarn vitest run test/stores/composer.spec.js test/components test/pages/ComposePage.spec.js test/pages/PopupPage.spec.js`. Expected: FAIL.
- [ ] **Step 4: Implement.** Reuse the slider label scheme from `i18n labels.verity` and `labels.valence`, and the type and tier icons from `src/icons.js`.
- [ ] **Step 5: Confirm they pass.** Run the same tests. Expected: PASS.
- [ ] **Step 6: Commit:** `feat: composer with suggest, distill, multi-stake, references; popup and compose pages`

### Task 10: Outbox

**Files:**
- Create: `src/stores/outbox.js`, `src/components/OutboxBadge.vue`, `src/components/OutboxList.vue`
- Modify: `src/stores/composer.js` (queue on `network`), `src/pages/SettingsPage.vue` (mount `OutboxList`), `src/App.vue` (call `flush` on start and on `online`)
- Test: `test/stores/outbox.spec.js`, `test/components/Outbox*.spec.js`

**Interfaces:**
- Consumes: `useRhizome`, `useSessionStore`, `getKV`, `stakePayload`.
- Produces:
  - `OutboxItem = { clientId, kind: 'stake'|'vote', payload, queuedAt: ISOString, attempts, lastError: {kind, message}|null, state: 'queued'|'failed' }`
  - `useOutboxStore`:
    - state: `items`
    - getters: `count`, `failedCount`
    - actions: `load()`, `enqueue(kind, payload)`, `flush(): Promise<void>`, `retry(clientId)`, `discard(clientId)`
  - `isQueueable(err: RhizomeError): boolean`, true only for `kind === 'network'`.
  - `findExistingStake(client, payload, queuedAt, speakerId): Promise<entry|null>`. Calls `list({ q: payload.thought, speaker_id, after: queuedAt, limit: 20 })` and returns the entry whose `thought` matches exactly.
- Flush rules, from the spec's outbox section:
  - Single-flight: a second `flush()` while one is running returns the same promise.
  - Items are sent oldest first.
  - A stake whose `attempts > 0` gets the `findExistingStake` check before posting. A match is removed without posting.
  - `auth` calls `session.expire()` and stops the flush, keeping the queue.
  - `validation`, `forbidden` and `notFound` mark the item `failed`.
  - `network` increments `attempts` and stops the flush.
  - `csrf` is handled by the client's single retry. If it still fails, the item is marked `failed`.

- [ ] **Step 1: Write the failing tests,** one per flush rule above.
  - Review Focus 3: two `flush()` calls in the same tick result in exactly one `POST /stake`. Assert it with a request counter in the msw handler.
  - With `attempts:1`, a matching entry returned by `/list` means no POST and the item is removed.
  - Queued items survive `load()` from KV.
  - `OutboxBadge` shows `count + failedCount` and is hidden at 0.
  - `OutboxList` retry and discard call the store.
  - A composer `network` error enqueues the item and returns `{queued:true}`.
  - Review Focus 2 regression: a `validation` error never enqueues.
- [ ] **Step 2: Confirm they fail.** Run `yarn vitest run test/stores/outbox.spec.js test/components/Outbox*`. Expected: FAIL.
- [ ] **Step 3: Implement.** Register Background Sync tag `jot-outbox` when `'sync' in ServiceWorkerRegistration.prototype`. The PWA service worker handles it in Task 13.
- [ ] **Step 4: Confirm they pass.** Run the same tests. Expected: PASS.
- [ ] **Step 5: Commit:** `feat: offline outbox with single-flight flush and duplicate check`

### Task 11: Feed

**Files:**
- Create: `src/stores/feed.js`, `src/components/ThoughtCard.vue`, `src/components/FeedFilters.vue`, `src/pages/FeedPage.vue`, `src/layouts/AppLayout.vue`
- Modify: `src/layouts/MainLayout.vue` (delete it once `AppLayout` replaces it in `routes.js`)
- Test: `test/stores/feed.spec.js`, `test/components/ThoughtCard.spec.js`, `test/components/FeedFilters.spec.js`, `test/pages/FeedPage.spec.js`

**Interfaces:**
- Consumes: `useRhizome` (`list`, `peers`, `peerSearch`, `speakers`), `getKV`.
- Produces:
  - `useFeedStore` state:
    - `filters: { q, type, domain, tier, source: 'all'|'mine'|{ peer: node_id } }`
    - `ids`, `byId`, `nextCursor`, `loading`, `offline: boolean`, `peers`
  - Actions: `setFilters(patch)` (resets and loads), `load()`, `loadMore()`, `upsert(entry)`, `loadPeers()`.
  - `source: 'mine'` sends `speaker_id = session.account.speaker.speaker_id`.
  - `source: {peer}` calls `peerSearch(node_id, query)` and maps each entry to `{ ...entry, id: entry.stake_id, remote: true, peer_id: node_id, reply_count: data.reply_counts?.[entry.stake_id] }`.
  - Every other request sends `roots: 1`.
  - Each successful first page is saved to KV `feed.lastPage`. A `network` error loads it and sets `offline: true`.
  - `ThoughtCard` props: `{ entry }`. It shows the speaker, the time (relative), type, domain and tier badges, verity and valence, and the reply count. It emits `open(entry)`, `reply(entry)` and `vote(entry)`.
  - `AppLayout` contains a header with `OutboxBadge` and the account menu, a bottom navigation on narrow screens (Feed / Compose / Settings), and a side rail at `$q.screen.gt.sm`.

- [ ] **Step 1: Write the failing tests.**
  - Changing the filters resets the cursor and sends the expected query, including `roots=1`.
  - `loadMore` sends `cursor=next_cursor` and appends entries without duplicating ids.
  - The `mine` source sends `speaker_id`.
  - The peer source calls `/api/rhizome/v1/peers/rhizome%3Apeer/search` and marks entries `remote`.
  - An offline fallback shows the saved page with the `may be out of date` notice.
  - `upsert` replaces the entry in place.
  - `ThoughtCard` renders each type and tier and emits its events.
  - `FeedFilters` debounces `q` by 300 ms.
  - `FeedPage` shows skeletons while loading, and `open` routes to `/t/:id`, adding `?peer=` for remote entries.
- [ ] **Step 2: Confirm they fail.** Run `yarn vitest run test/stores/feed.spec.js test/components/ThoughtCard.spec.js test/components/FeedFilters.spec.js test/pages/FeedPage.spec.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Confirm they pass.** Run the same tests. Expected: PASS.
- [ ] **Step 5: Commit:** `feat: feed with filters, peer sources, paging and offline fallback`

### Task 12: Thread, votes and replies

**Files:**
- Create: `src/stores/thread.js`, `src/components/ThreadTree.vue`, `src/components/VotePanel.vue`, `src/pages/ThreadPage.vue`
- Test: `test/stores/thread.spec.js`, `test/components/ThreadTree.spec.js`, `test/components/VotePanel.spec.js`, `test/pages/ThreadPage.spec.js`

**Interfaces:**
- Consumes: `useRhizome` (`thread`, `votes`, `vote`, `reference`), `useComposerStore.setReplyTarget`, `useOutboxStore.enqueue`, `useFeedStore.upsert`.
- Produces:
  - `buildTree(nodes): Array<{ entry, children }>`, exported pure. It builds the tree from `reply_to`, puts orphans at the root, and sorts siblings by timestamp ascending.
  - `useThreadStore`:
    - state: `{ rootId, focusId, peerId, nodes: byId, tree, votes: { [id]: { original, aggregate, iris, mine? } }, loading }`
    - actions:
      - `open(id, peerId?)`
      - `loadVotes(id)`
      - `castVote(id, verity, valence)`: optimistic. It sets `votes[id].mine`, recomputes `aggregate` locally, then replaces it with the server's `/votes` result. On `network` it enqueues a vote. On any other error it rolls back.
  - `VotePanel` props: `{ entryId }`. It has verity and valence sliders initialised from `mine`, otherwise from `aggregate`, otherwise from `original`, and shows the aggregate with its count.
  - `ThreadPage` route `/t/:id?peer=`. It shows the focus entry highlighted, a Reply action that opens a `ThoughtComposer` in reply mode below the node, references resolved through `client.reference` and shown as linked cards, and Back.

- [ ] **Step 1: Write the failing tests.**
  - `buildTree` with nested replies and an orphan.
  - Review Focus 5: `open('fourthought:stake:x', 'rhizome:peer')` sends `peer_id` on `/thread`, and `castVote` sends `peer_id` on `/vote` and `/votes`.
  - An optimistic vote is rolled back on `forbidden`.
  - A `network` error enqueues a `vote` outbox item.
  - A 404 from the thread shows `Thought not found`.
  - `VotePanel` initialises from `mine` over `aggregate` over `original`.
  - Reply posts through the composer with `reply_to` and inserts the new node under its parent with a pending state, which clears once the server answers.
- [ ] **Step 2: Confirm they fail.** Run `yarn vitest run test/stores/thread.spec.js test/components/ThreadTree.spec.js test/components/VotePanel.spec.js test/pages/ThreadPage.spec.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Confirm they pass.** Run the same tests. Expected: PASS.
- [ ] **Step 5: Commit:** `feat: thread view with replies, references and optimistic voting`

### Task 13: PWA mode, service worker and dev proxy

**Files:**
- Create: `src-pwa/*` (from `quasar mode add pwa`), `src-pwa/custom-service-worker.js`
- Modify: `quasar.config.js`, `src-pwa/manifest.json`, `public/icons/*` (regenerated with `yarn icons`)
- Test: `test/pwa/service-worker.spec.js`, `test/config/quasar-config.spec.js`

**Interfaces:**
- Consumes: the outbox flush (Task 10). The service worker posts `{ type: 'outbox.flush' }` to its clients on a `sync` event with tag `jot-outbox`, and `App.vue` listens and calls `outbox.flush()`.
- Config:
  - `pwa.workboxMode: 'InjectManifest'`.
  - The service worker precaches the shell and never caches `/api/*` (network-only).
  - `build.vueRouterMode` is `'history'` for PWA and `'hash'` for bex. Choose with `ctx.modeName`.
  - `devServer.proxy: { '/api': { target: process.env.RHIZOME_URL || 'http://127.0.0.1:4444', changeOrigin: true } }`, with the `Origin` header rewritten to the target origin in `configure(proxy)`. Rhizome compares `Origin` with its own `request.host_url`. With `changeOrigin: true`, `Host` becomes the target, so the rewritten `Origin` matches. This holds for both a local node and a remote `RHIZOME_URL`.
  - Manifest:
    - `name: 'FourThought Jot'`, `short_name: 'Jot'`, `start_url: '/'`, `display: 'standalone'`
    - `theme_color: '#121212'`, `background_color: '#121212'`
    - `share_target: { action: '/compose', method: 'GET', params: { title: 'title', text: 'text', url: 'ref' } }`

- [ ] **Step 1: Write the failing tests.**
  - Load `custom-service-worker.js` with a fake `self`.
  - A fetch to `/api/fourthought/list` is not answered by the cache handler.
  - A `sync` event with tag `jot-outbox` posts `outbox.flush` to every client.
  - The config test imports `quasar.config.js` with `ctx.modeName = 'pwa'` and asserts history mode and the proxy target. With `'bex'` it asserts hash mode.
  - `App.vue` calls `outbox.flush` on an `outbox.flush` message.
- [ ] **Step 2: Confirm they fail.** Run `yarn vitest run test/pwa test/config`. Expected: FAIL.
- [ ] **Step 3: Implement,** then run `yarn icons` to regenerate the icon sets.
- [ ] **Step 4: Confirm they pass.** Run the same tests. Expected: PASS.
- [ ] **Step 5: Check the PWA build.** Run `yarn build:pwa`. Expected: `dist/pwa/sw.js` and `dist/pwa/manifest.json` exist, and the manifest contains `share_target`.
- [ ] **Step 6: Commit:** `feat(pwa): PWA mode with InjectManifest SW, share target and dev API proxy`

### Task 14: Remove legacy code and pass the full coverage gate

**Files:**
- Delete: `src/stores/main.js`, `src/services/fourthought.js`, `src/pages/Error404.vue` (replace with `src/pages/NotFoundPage.vue`), `src/index.template.html`, `babel.config.js`
- Modify: `src/constants/fourthought.js` (keep the constants; `normalizeTier` and `normalizeDomain` are used by the composer), `src/boot/pinia.js`, `src/i18n/en-US/index.js` (drop the server-list strings)
- Test: `test/constants/fourthought.spec.js`, `test/pages/NotFoundPage.spec.js`

- [ ] **Step 1: Write the failing tests.**
  - `normalizeDomain('general')` is `'cognicism'`.
  - An unknown domain falls back.
  - `normalizeTier('x')` throws.
  - `NotFoundPage` links to `/`.
- [ ] **Step 2: Delete the legacy files and fix the imports.** Then confirm nothing still refers to them: `grep -rn "stores/main\|services/fourthought" src src-bex` should find nothing.
- [ ] **Step 3: Run the full gate.** Run `yarn lint && yarn test`. Expected: PASS, with coverage at 100% on all four metrics. If any uncovered branch remains, add the missing test to the task that owns that file. Never add an exclusion.
- [ ] **Step 4: Check every build.** Run `yarn build`. Expected: the PWA, Chrome and Firefox builds all succeed.
- [ ] **Step 5: Commit:** `refactor: remove multi-server legacy store and client`

### Task 15: End-to-end tests for the PWA against a real Rhizome node

**Files:**
- Create: `playwright.config.js`, `e2e/fixtures/rhizome-node.js`, `e2e/fixtures/seed.py`, `e2e/pwa/*.spec.js`

**Interfaces:**
- `e2e/fixtures/rhizome-node.js` exports `startNode({ rhizomeDir = process.env.RHIZOME_DIR || '../rhizome' }): Promise<{ url, admin: {login, password}, member: {login, password}, stop() }>`. It:
  - makes a temporary `HOME` (`fs.mkdtemp`)
  - picks a free port
  - runs `seed.py` through `<rhizomeDir>/.venv/bin/python`. `seed.py` creates the admin with `rhizome.accounts.create_admin`, and a member through `AccountService().create_account(login_name, display_name, password, authority='speaker', grants={'stake': True})`.
  - starts the server with `RHIZOME_ACCOUNTS_ENABLED=true`, `RHIZOME_NETWORK_PEER_ENABLED=false` and `RHIZOME_AUTOUPDATE=off`
  - waits for `/api/health` to return 200
- Playwright:
  - a global setup starts the node and writes `{url, …}` to `e2e/.node.json`
  - the `webServer` runs `quasar dev -m pwa` with `RHIZOME_URL` set to the node URL
  - one `pwa` project (Chromium)
- Specs, one file per area:

  | File | Covers |
  | --- | --- |
  | `auth.spec.js` | login, reload keeps the session, logout, wrong password error |
  | `stake.spec.js` | one stake per tier; a question has verity disabled; a two-sentence thought shows Rhizome's message inline |
  | `multi.spec.js` | manual multi-stake of 3 rows |
  | `ai.spec.js` | suggest and distill; `test.skip` unless `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` is set |
  | `feed.spec.js` | search, type filter, the `mine` source, load more |
  | `thread.spec.js` | the member replies to the admin's thought; the thread shows the nested reply |
  | `vote.spec.js` | vote; the aggregate count increases; the vote persists after reload |
  | `reference.spec.js` | attach a reference by id; open it from the card |
  | `offline.spec.js` | `context.setOffline(true)`, stake, the badge shows 1, `setOffline(false)`; exactly one entry with that text exists on the node, checked with `/api/fourthought/list?q=` |

- [ ] **Step 1: Write the fixture and `auth.spec.js`.** Run `yarn e2e e2e/pwa/auth.spec.js`. Expected: PASS.
- [ ] **Step 2: Write the remaining specs.** Run `yarn e2e --project=pwa`. Expected: all pass, with `ai.spec.js` skipped when no key is set.
- [ ] **Step 3: Commit:** `test(e2e): PWA end-to-end suite against a real Rhizome node`

### Task 16: End-to-end tests for the extension (Chromium and Firefox)

**Files:**
- Create: `e2e/bex/chromium.spec.js`, `e2e/bex/firefox-smoke.mjs`, `e2e/bex/fixtures.js`, `e2e/bex/harness.html`, `e2e/bex/harness.js`
- Modify: `playwright.config.js` (add a `bex-chromium` project that depends on a `yarn build:chrome` global step), `package.json` (`e2e:firefox` script)

**Interfaces:**
- `e2e/bex/fixtures.js` exports `testCopy(buildDir, nodeUrl): Promise<string>`. It copies the build to a temp folder and adds `<nodeUrl>/*` to `host_permissions` in the copy's manifest. Automation can't click a permission prompt, so the copy grants node access at install. The `permissions.request` path is covered by unit tests (Tasks 5 and 8).
- The fixture launches `chromium.launchPersistentContext` with `--load-extension=<chrome copy>` and exposes the `extensionId` from the service worker URL.
- The Chromium spec:
  1. open `chrome-extension://<id>/www/index.html#/options`
  2. enter the node URL and Save; assert Grant access is not shown
  3. log in
  4. open a page served by the fixture with known text and select it, then open `#/popup` in a new tab after that one. The `selection.get` path is unit-tested, so in end-to-end the prefill goes through `popup.prefill`: the spec writes it with `chrome.storage.local.set` from the options page.
  5. stake
  6. assert the entry exists on the node with the selected text
  7. log out
- The Firefox smoke script:
  - copies `dist/bex-firefox` with `testCopy`, and also adds `e2e/bex/harness.html` and `harness.js` to the copy
  - runs `web-ext run --source-dir <copy> --pref extensions.webextensions.uuids='{"<gecko id>":"<fixed uuid>"}' --start-url moz-extension://<fixed uuid>/harness.html`
  - The harness page runs in an extension page, like the popup. It sends the real background `node.set`, then `rhizome` messages for login → stake → vote → logout, and posts the results to a local collector started by the script. The script asserts all four results are 200.
  - If `web-ext` rejects a `moz-extension:` start URL, open the harness from a `runtime.onInstalled` listener added to the copy's background scripts instead. Use this only in the test copy, never in `src-bex`.

- [ ] **Step 1: Write the Chromium spec.** Run `yarn e2e --project=bex-chromium`. Expected: PASS.
- [ ] **Step 2: Write the Firefox smoke test.** Run `yarn e2e:firefox`. Expected: it prints `firefox smoke: login 200, stake 200, vote 200, logout 200` and exits 0.
- [ ] **Step 3: Commit:** `test(e2e): extension end-to-end tests for Chromium and Firefox smoke`

### Task 17: CI, deployment configs and README

**Files:**
- Create: `.github/workflows/ci.yml`, `deploy/Caddyfile`, `deploy/nginx.conf`, `deploy/docker-compose.yml`
- Modify: `README.md` (rewrite)
- Test: `test/deploy/configs.spec.js`

**Interfaces:**
- Deployment configs: `/api/*` and `/.well-known/rhizome` proxy to `RHIZOME_UPSTREAM` (default `127.0.0.1:4444`), preserving `Host`. Everything else serves `dist/pwa`, falling back to `index.html` and serving `sw.js` with `Cache-Control: no-cache`.
- `docker-compose.yml` runs Caddy (serving the mounted `dist/pwa`) and Rhizome as two services. The Rhizome image is the operator's own build. The compose file has a `RHIZOME_IMAGE` variable and documents it.
- CI:
  - **`unit` job:** Node 22, `yarn --frozen-lockfile`, `yarn lint`, `yarn test`, `yarn build`.
  - **`e2e` job:** check out `speakerjohnash/rhizome` at `73979fb` into `../rhizome`, set up `uv`, run `uv sync`, install Playwright Chromium, run `yarn e2e`, then `xvfb-run yarn e2e:firefox` with Firefox installed.
- The README covers:
  - what Jot is
  - the two builds
  - deploying the PWA behind a node, with the Caddy and nginx snippets
  - installing the extension and setting the home node
  - development (`yarn dev`, `RHIZOME_URL`)
  - testing (`yarn test`, `yarn e2e`)
  - the spike finding on the origin rule

- [ ] **Step 1: Write the failing config test.** Parse `deploy/Caddyfile` and `deploy/nginx.conf` as text and assert that both route `/api/*` and `/.well-known/rhizome` upstream and have the SPA fallback.
- [ ] **Step 2: Confirm it fails.** Run `yarn vitest run test/deploy`. Expected: FAIL.
- [ ] **Step 3: Write the configs, the workflow and the README.**
- [ ] **Step 4: Confirm it passes.** Run `yarn vitest run test/deploy && yarn test`. Expected: PASS.
- [ ] **Step 5: Manual check.** Follow the README's Caddy instructions against a local node, then run `curl -s localhost:<port>/api/account`. Expected: `{"authenticated":false}`.
- [ ] **Step 6: Commit:** `ci: unit and e2e workflows; docs and deploy configs for node-served PWA`
