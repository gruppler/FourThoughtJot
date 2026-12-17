# Admin Pages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace Jot's single Admin page with six admin pages (Node, Network, Approvals, People, Iris, Usage) under `/admin/<page>`, with a side list on desktop and a drill-down list on phones, covering every node-admin job Rhizome's own page offers.

**Architecture:** `AdminShell.vue` is the `/admin` route: a side list (desktop) or the list itself (phone, at `/admin`) plus a `<router-view>` for the page. Each page is its own component in `src/pages/admin/`. A composable carries the save/status handling today's `AdminPage.vue` has inline; a Pinia store holds the badge counts. Every Rhizome call goes through new methods on the existing client.

**Tech Stack:** Vue 3, Quasar 2, Pinia, vue-router 4, Vitest with MSW (`test/msw/handlers.js`), Playwright (`e2e/pwa`).

**Spec:** `docs/superpowers/specs/2026-12-17-admin-pages-design.md`

## Global Constraints

- Routes: `/admin/node`, `/admin/network`, `/admin/approvals`, `/admin/people`, `/admin/iris`, `/admin/usage`. On a desktop (`$q.screen.gt.xs`), `/admin` replaces itself with `/admin/node`; on a phone `/admin` is the list.
- `/admin?request=<node_id>` (already-sent notifications) goes to `/admin/network?request=<node_id>`, keeping every other query key.
- Every admin route keeps `meta: { auth: true, admin: true }` (set on the parent; vue-router merges it into children).
- The app's rail (Feed, Iris, Settings, Admin in `AppLayout.vue`) does not change; the Admin entry carries no total.
- Opaque surfaces over the page texture (style guide; `test/css` guard). Tooltips are `q-tooltip`, never `title`.
- User-facing strings go through `t()` with keys added to `src/i18n/en-US/index.js`.
- Deleting a speaker asks for confirmation; there is no undo toast for it.
- API keys typed in the browser, custom chat prompts, and model choice are not on any admin page.
- Unit runs: `vtest <files>` (full suite: `vtest`). E2E: `export PATH=/home/gruppler/.nvm/versions/node/v22.22.2/bin:$PATH && npx playwright test <files> --project=pwa --trace off`. Lint: `npx eslint --ext .js,.vue src src-pwa test e2e`.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, on branch `dev`.

## Review Focus

- **A node that lacks an endpoint** (older Rhizome: `/api/admin/update/*`, `/api/fourthought/exchanges` or `/api/cost` answer 404): the page hides that section, or says the node does not offer it; it does not show an error banner, and its badge counts 0. Tests in Tasks 3, 4, 7, 9.
- **Opening a page by its address on a phone** (`/admin/people` from a link): the page shows with a Back control to `/admin`, and the list does not show over it. Test in Task 2.
- **An administrator's own account and other admins in People:** Rhizome shows admins with every access on; suspend, access, and delete are not offered for an `authority: 'admin'` row. Test in Task 6.
- **Applying an update the node refuses** (409: a run in progress, blockers): the refusal's `error` text shows and the button comes back; the page does not wait for a restart. Test in Task 4.
- **Approving while the list is stale** (the exchange was decided elsewhere, 400/409): the error shows on that item, and the list reads again. Test in Task 7.

---

### Task 1: Shared admin action handling

**Files:**
- Create: `src/composables/admin-action.js`, `src/components/AdminStatus.vue`
- Test: `test/composables/admin-action.spec.js`

**Interfaces:**
- Produces: `useAdminAction() -> { status: Ref<{ text: string, error: boolean } | null>, busy: Ref<string | null>, say(text: string, error?: boolean): void, run<T>(what: string, fn: () => Promise<T>, { done?: string, failed: string }): Promise<T | undefined> }`. `run` sets `busy` to `what`, awaits `fn`, says `done` when given, says `err.message || failed` as an error on rejection and resolves `undefined`, and clears `busy`. A success message clears after 4000 ms; an error stays. Timers stop on unmount.
- Produces: `<admin-status :status="status" />`, rendering `data-test="admin-status"`, `role="status"`, `text-positive` / `text-negative` as today's `AdminPage.vue` lines 8-15.

- [ ] **Step 1: Write the failing tests**: `it('says what an action came to, and clears success after a while')` (fake timers: `run('x', async () => 1, { done: 'Saved', failed: 'No' })` resolves 1, `busy` is `'x'` during and `null` after, `status` is `{ text: 'Saved', error: false }`, null after 4000 ms); `it('keeps the reason an action failed')` (rejecting `new Error('Nope')` gives `{ text: 'Nope', error: true }` still present after 10000 ms; a rejection with no message gives the `failed` text).
- [ ] **Step 2: Run** `vtest test/composables/admin-action.spec.js`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** the composable and component from the interfaces above.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): shared handling for an admin action's outcome`.

### Task 2: Admin shell, routes, and today's page split into Node, Network, and Iris

**Files:**
- Create: `src/pages/admin/AdminShell.vue`, `src/pages/admin/AdminNodePage.vue`, `src/pages/admin/AdminNetworkPage.vue`, `src/pages/admin/AdminIrisPage.vue`, `src/pages/admin/pages.js`
- Modify: `src/router/routes.js:11`, `src/utils/notification.js:14-20`
- Delete: `src/pages/AdminPage.vue` (its parts move as below)
- Test: `test/pages/admin/AdminShell.spec.js`; move `test/pages/AdminPage.spec.js` into `test/pages/admin/AdminNodePage.spec.js`, `AdminNetworkPage.spec.js`, `AdminIrisPage.spec.js`; modify `test/utils/notification.spec.js:27-29`; modify `e2e/pwa/admin.spec.js`.

**Interfaces:**
- Consumes: Task 1.
- Produces: `ADMIN_PAGES` in `pages.js`: `[{ name: 'node', label: 'Node', icon }, { name: 'network', label: 'Network', icon }, { name: 'approvals', label: 'Approvals', icon }, { name: 'people', label: 'People', icon }, { name: 'iris', label: 'Iris', icon }, { name: 'usage', label: 'Usage', icon }]`, icons from `src/icons.js` (add to it where missing).
- Produces: routes, replacing the single admin route:
  ```js
  { path: 'admin', component: () => import('pages/admin/AdminShell.vue'), meta: { auth: true, admin: true },
    children: [
      { path: '', name: 'admin', beforeEnter: (to) => to.query.request ? { path: '/admin/network', query: to.query } : true },
      ...ADMIN_PAGES.map(({ name }) => ({ path: name, name: `admin-${name}`, component: () => import(`pages/admin/Admin${cap(name)}Page.vue`) })),
    ] }
  ```
  Pages added by later tasks are listed in `ADMIN_PAGES` now; until a task creates a page, its route component is a one-line placeholder in `AdminShell.vue`'s folder (`AdminSoonPage.vue`, "Coming"). Each later task swaps its own route over.
- Produces: `notificationRoute` sends `connection` to `{ path: '/admin/network', query: { notification, request } }` and `listeners` to `{ path: '/admin/node', query: { notification } }`.
- Shell behavior: on `/admin` (no child page) on a desktop, `router.replace('/admin/node')`; on a phone, the shell shows only the list (`data-test="admin-list"`, a `q-list` of `q-item`s with `to`, a chevron, and the badge from Task 3 once it exists). On a child page on a phone, the shell shows only the page, with a header row: a Back button (`data-test="admin-back"`) to `/admin` and the page's label. On a desktop it shows the side list (`data-test="admin-nav"`, the active item marked with `aria-current="page"`) beside the page. `?notification=` marking read moves from the page into the shell.
- Content moves: Node gets name, Iris name, connection address, and the live feed card. Network gets sharing, connection requests (with `?request=` highlight), and connected nodes with Disconnect. Iris gets model warmth. Each page polls its own reads every `REFRESH_MS` (5000) while visible, as today; `REFRESH_MS`, `WARM_POLL_MS`, and `WARM_WAIT_MS` move to the page that uses them.

- [ ] **Step 1: Move the existing tests** into the three page spec files unchanged except for the mount path (`/admin/node` etc.) and component; add `AdminShell.spec.js` with:
  - `it('opens Node on a desktop')`: Quasar screen `gt.xs` true, push `/admin`, expect route `/admin/node`.
  - `it('lists the pages on a phone, and each opens with a way back')`: `gt.xs` false, push `/admin`, expect six `admin-list` items in `ADMIN_PAGES` order; click People, expect route `/admin/people`, no `admin-list`, and `admin-back` linking `/admin`.
  - `it('sends an old request link to Network')`: push `/admin?request=rhizome:willow&notification=n`, expect `/admin/network` with both query keys.
  - `it('marks the open page in the side list')`: desktop, `/admin/network`, the Network item has `aria-current="page"`.
  - Update `notification.spec.js` expectations to the two new paths.
- [ ] **Step 2: Run** `vtest test/pages/admin test/utils/notification.spec.js`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the shell, the three pages from `AdminPage.vue`'s parts, the routes, and `notificationRoute`; delete `AdminPage.vue` and its old spec.
- [ ] **Step 4: Run** `vtest test/pages/admin test/utils/notification.spec.js test/router`. Expected: PASS.
- [ ] **Step 5: Update `e2e/pwa/admin.spec.js`**: the administrator reaches Node from the rail and Network from the side list; the member test is unchanged. Run it. Expected: 2 passed.
- [ ] **Step 6: Commit** `feat(admin): admin pages with their own addresses, a side list, and a phone list`.

### Task 3: Badges

**Files:**
- Create: `src/stores/admin.js`, `src/utils/approvals.js`
- Modify: `src/services/rhizome/client.js` (add `exchanges`, `updateStatus`), `src/pages/admin/AdminShell.vue`, `src/stores/reset-on-session.js`, `test/msw/handlers.js`
- Test: `test/stores/admin.spec.js`, `test/utils/approvals.spec.js`, `test/pages/admin/AdminShell.spec.js`

**Interfaces:**
- Produces (client): `exchanges() -> GET /api/fourthought/exchanges`; `updateStatus() -> GET /api/admin/update/status`.
- Produces (`src/utils/approvals.js`), following Rhizome's `loadSpeakerApprovals` (rhizome/templates/static/fourthought.js:2573):
  - `identityPending(exchange) -> '' | 'origin' | 'upgrade' | 'speaker' | 'verify'`: non-empty only when `status === 'held'` and `result.canonical_transport.status === 'pending'`; the kind comes from the first of the reason codes `origin-trust-required`, `speaker-upgrade-required`, `speaker-approval-required`, else `'verify'`.
  - `approvalGroups(data) -> { requests, decide, waiting, retention }`: `requests = data.source_requests ?? []`; held = `exchanges` with `status === 'held'` and (`approved` or `action === 'claim'` or `identityPending`); `decide` = held not approved; `waiting` = held approved; `retention = data.reference_retention ?? []`. All empty when `data.admin` is false.
  - `pendingCount(data) -> number` = `requests.length + decide.length`.
- Produces (`useAdminStore`): state `requests: number`, `approvals: number`, `updateReady: boolean`; action `refresh(): Promise<void>` reads `pairRequests().incoming.length`, `pendingCount(await exchanges())`, and `updateStatus().update_available` with `Promise.allSettled`; a rejected read leaves its value at 0 or false. `reset()` for `reset-on-session.js`.
- Shell: shows `requests` on Network and `approvals` on Approvals as a `q-badge` with the number (hidden at 0), and a dot `q-badge` on Node when `updateReady`, in both the side list and the phone list. It calls `refresh()` on mount and whenever the count of `notifications.incoming` items with `ADMIN_EVENTS.has(item.event)` changes. Pages that decide something call `useAdminStore().refresh()` after it.
- MSW: `rhizome.state.exchanges = { admin: true, exchanges: [], source_requests: [], reference_retention: [] }`, `rhizome.state.updateStatus = { version: '1.0.0', latest: '1.0.0', update_available: false, can_apply: false, blockers: [] }`, served to admins (403 otherwise).

- [ ] **Step 1: Write the failing tests**:
  - `approvals.spec.js`: `it('counts source requests and held items that wait on a decision, as Rhizome does')` with one source request, one held unapproved claim, one held approved reply, one held unapproved vote without pending identity, and one accepted exchange; expect `decide` = [claim], `waiting` = [reply], `pendingCount` = 2. `it('names why an identity is pending')` covers the four kinds. `it('is empty for a non-admin')`.
  - `admin.spec.js`: `it('reads the counts, and leaves at nothing what a node cannot say')` with exchanges and update status 404, expecting `approvals` 0 and `updateReady` false, and `requests` from two pair requests = 2.
  - Shell: `it('shows what waits beside each page')` (two requests, one claim, update available: Network shows 2, Approvals 1, Node a dot); `it('reads the counts again when an admin notification arrives')`.
- [ ] **Step 2: Run** `vtest test/utils/approvals.spec.js test/stores/admin.spec.js test/pages/admin/AdminShell.spec.js`. Expected: FAIL.
- [ ] **Step 3: Implement** the utilities, store, client methods, MSW handlers, and shell badges.
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): each page shows what waits on it`.

### Task 4: Node page: addresses, push contact, and software updates

**Files:**
- Modify: `src/pages/admin/AdminNodePage.vue`, `src/services/rhizome/client.js`, `test/msw/handlers.js`
- Test: `test/pages/admin/AdminNodePage.spec.js`

**Interfaces:**
- Consumes: Task 1 `useAdminAction`, Task 3 `updateStatus`.
- Produces (client): `prepareShare(scope: 'same_computer' | 'local_network' | 'internet') -> POST /api/rhizome/v1/settings { prepare_share: true, address_scope: scope }` (answers the settings, whose `addresses[0]` is the address to copy); `checkUpdate() -> POST /api/admin/update/check`; `applyUpdate(target: string, confirmReleaseSwitch: boolean) -> POST /api/admin/update/apply { target, confirm_release_switch }` (202 `{ status: 'restarting', target }`; 409 `{ error, status }`).
- Page sections, in order: **Names** (today's two fields); **Connection address**, with three buttons "This computer", "Local network", "Internet" (`data-test="admin-copy-<scope>"`) that call `prepareShare` and copy `addresses[0]` without `https://` (Quasar `copyToClipboard`), saying "Connection address copied"; **Shared links**: `app_url` input and Save (`{ app_url }`), empty allowed; **Push notifications contact**: `web_push_contact.saved` input, placeholder `web_push_contact.default`, Save (`{ web_push_contact }`); **Live feed** (today's card; `id="listeners"` so `/admin/node#listeners` scrolls to it, and the `listeners` notification route gains `hash: '#listeners'`); **Software**, only when `updateStatus` answers: version, "Up to date" or "Version {latest} is ready", Check (`checkUpdate`), and Update (`data-test="admin-update-apply"`, enabled when `can_apply`; `blockers` listed). Update asks for confirmation in a `q-dialog`, with a checkbox for switching to a managed release when `managed_transition`. On 202, the page shows "Restarting…" and polls `updateStatus` every 3000 ms; when the version equals the target, it calls `window.location.reload()`; after 120000 ms it says "The node has not come back yet" and stops.
- MSW: `prepare_share` sets `addresses` by scope (`same_computer` → `https://127.0.0.1:4445`, `local_network` → `https://192.168.1.2:4445`, `internet` → `https://home.test:4445`); settings gain `app_url: ''` and `web_push_contact: { value: 'mailto:ops@home.test', saved: '', default: 'mailto:ops@home.test' }`; update check/apply with `rhizome.state.updateStatus` and `rhizome.state.updateApply` (a status code and body).

- [ ] **Step 1: Write the failing tests**: `it('copies the address for the scope chosen')` (clipboard spy gets `192.168.1.2:4445`); `it('saves the shared-link address and the push contact')`; `it('hides Software where the node cannot update itself')` (404); `it('offers an update, and asks before applying it')`; `it('shows why the node refused an update, and offers it again')` (409 `{ error: 'an agent run or write request is in progress; try again when it finishes' }`, which shows that text, enables the button, and makes no status polling); `it('reloads once the node comes back on the new version')` (fake timers, version changes on the second poll, `location.reload` spy called).
- [ ] **Step 2: Run** `vtest test/pages/admin/AdminNodePage.spec.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): Node page copies addresses, saves contacts, and updates the software`.

### Task 5: Network page: connect to a node by its address

**Files:**
- Modify: `src/pages/admin/AdminNetworkPage.vue`, `src/services/rhizome/client.js`, `test/msw/handlers.js`
- Test: `test/pages/admin/AdminNetworkPage.spec.js`

**Interfaces:**
- Produces (client): `connectPeer(address: string) -> POST /api/rhizome/v1/peers { address }`, answering 202 `{ request, status: 'pending', fingerprint }` or 400 `{ error }`.
- Page: a "Connect to a node" input (`data-test="admin-connect-address"`) and Connect button above the requests. On success it says "Request sent to {name}. Fingerprint {fingerprint}" (`request.name`, or the address), clears the input, and lists outgoing requests (`pairRequests().outgoing`) under "Waiting for them" with name and address. Each connected node gets "Show its thoughts", a link to `{ path: '/', query: { peer: node_id } }` (as `src/utils/feed-query.js` writes a peer source).
- MSW: `POST /api/rhizome/v1/peers` records into `rhizome.state.pairOutgoing` and answers 202; an address of `bad.test` answers 400 `{ error: 'could not reach that node' }`.

- [ ] **Step 1: Write the failing tests**: `it('asks a node to connect, and lists it as waiting')`; `it('says why a node could not be asked')`; `it('opens a connected node\'s thoughts in the feed')` (link `to` is `/?peer=peer-1`).
- [ ] **Step 2: Run** `vtest test/pages/admin/AdminNetworkPage.spec.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): Network page connects to a node by its address`.

### Task 6: People page

**Files:**
- Create: `src/pages/admin/AdminPeoplePage.vue`
- Modify: `src/router/routes.js` (People route), `src/services/rhizome/client.js`, `test/msw/handlers.js`
- Test: `test/pages/admin/AdminPeoplePage.spec.js`

**Interfaces:**
- Produces (client): `adminSpeakers() -> GET /api/admin/speakers` (`{ accounts: [{ account: { account_id, login_name, status, created_at, last_login_at }, speaker: { speaker_id, display_name }, authority, access }] }`); `createSpeaker({ speaker_name, password, access }) -> POST /api/admin/speakers` (201); `updateSpeaker(accountId, { status?, access? }) -> PUT /api/admin/speakers/<id>`; `resetSpeakerPassword(accountId, newPassword) -> POST .../reset-password { new_password }`; `removeSpeaker(accountId) -> DELETE .../<id>` (`{ ok, released_stakes }`). Path ids are `encodeURIComponent`ed.
- Page: "Add a speaker" form (name, starting password with show/hide, the six access toggles with defaults `stake` on, the rest off); then one card per account: display name, login name, "Administrator" or status, last login (`formatTimestamp`). For non-admin rows: a Suspend/Reactivate button (`status` `suspended`/`active`), access toggles that save on change, "Reset password" (a dialog with a new password), and Delete (a `q-dialog`: "Delete {name}? Their thoughts stay, no longer tied to a login. This can't be undone.", then says "Deleted {name}; {count} thoughts released"). Admin rows show every access as on, read-only, with no actions.
- Access labels: `stake` "Stake thoughts", `use_local_models` "Use local models", `use_paid_models` "Use paid models", `use_subscription_models` "Use subscription models", `use_agents` "Use agents", `use_web_search` "Search the web".
- MSW: `rhizome.state.accounts` seeded from the existing `ada` (admin) and a member; handlers apply each change.

- [ ] **Step 1: Write the failing tests**: `it('adds a speaker with what they may do')`; `it('suspends and reactivates a speaker')`; `it('changes what a speaker may do')`; `it('resets a password')`; `it('deletes a speaker only once asked, and says how many thoughts were released')`; `it('offers no changes to an administrator')`; `it('shows the node\'s reason when it refuses a password')` (400 `{ error: 'Password must be at least 12 characters' }`).
- [ ] **Step 2: Run** `vtest test/pages/admin/AdminPeoplePage.spec.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): People page adds, suspends, and deletes speakers`.

### Task 7: Approvals page

**Files:**
- Create: `src/pages/admin/AdminApprovalsPage.vue`
- Modify: `src/router/routes.js`, `src/services/rhizome/client.js`, `test/msw/handlers.js`
- Test: `test/pages/admin/AdminApprovalsPage.spec.js`

**Interfaces:**
- Consumes: Task 3 `approvalGroups`, `identityPending`, `exchanges`, `useAdminStore().refresh`.
- Produces (client): `recognitionCandidates() -> GET /api/admin/source-recognition` (`{ accounts: [{ speaker_id, name }] }` and the rest as Rhizome answers); `decideSource(key, approve) -> POST /api/admin/source-recognition { key, approve }`; `decideExchange(id, approve, sources: Record<string, string>) -> POST /api/admin/source-recognition/<id> { approve, sources }`; `retryRetention(id) -> POST /api/fourthought/reference-retention/<id>/retry`.
- Page sections, each hidden when empty, with "Nothing waits for you" when all are: **Speakers to keep** (`requests`: `source.name`, the peer's name from `peers()`, Approve/Decline via `decideSource`); **To decide** (`decide`: "Historical claim", "Vote", or "Reply" · peer name; the draft's thought text where `draft` has it; a pending identity's explanation, the four texts of Rhizome's `identityPendingMessage`; for each source without `local_speaker_id`, a `q-select` of "New source" plus `recognitionCandidates().accounts`, read only when a claim waits; Approve/Decline via `decideExchange`); **Waiting on the other node** (`waiting`: "Approved on both nodes. Waiting for the exchange to finish." when `peer_approved`, else "Approved on this node. Still awaiting approval on the other node."); **References not saved** (`retention`, each with Retry). After each decision, it reads again and calls `useAdminStore().refresh()`. An error shows on its item.
- MSW: decisions update `rhizome.state.exchanges`; a decision on an id marked `rhizome.state.decided` answers 400 `{ error: 'Exchange is outside this view' }`.

- [ ] **Step 1: Write the failing tests**: `it('approves a speaker to keep')`; `it('approves a claim as one of this node\'s speakers')` (the select sends `sources: { k1: 'spk-ada' }`); `it('declines a held reply')`; `it('explains an identity still being verified')`; `it('lists what waits on the other node, without actions')`; `it('retries a reference that failed to save')`; `it('shows a refused decision on its item, and reads the list again')`; `it('says nothing waits when the queue is empty, or the node has no queue')` (404).
- [ ] **Step 2: Run** `vtest test/pages/admin/AdminApprovalsPage.spec.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): Approvals page decides what connected nodes sent`.

### Task 8: Iris page: goal and protocol

**Files:**
- Modify: `src/pages/admin/AdminIrisPage.vue`, `src/services/rhizome/client.js`, `test/msw/handlers.js`
- Test: `test/pages/admin/AdminIrisPage.spec.js`

**Interfaces:**
- Produces (client): `protocol() -> GET /api/protocol` (`{ goal, protocol, version }`); `saveProtocol(changes: { goal?: string, protocol?: string }) -> POST /api/protocol`.
- Page, above model warmth: **Goal** (a one-line input with Save, sending `{ goal }`) and **Protocol** (an autogrow textarea with "Version {version}" and Save, sending `{ protocol }`). Save is disabled while the text equals what the node has. After a protocol save, the version shown is the answer's `version`. A node changing them meanwhile replaces an unedited field, as names do on Node.

- [ ] **Step 1: Write the failing tests**: `it('saves the goal')`; `it('saves the protocol, and shows its new version')`; `it('keeps an edit when the node changes it meanwhile')`.
- [ ] **Step 2: Run** `vtest test/pages/admin/AdminIrisPage.spec.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): Iris page edits the goal and the protocol`.

### Task 9: Usage page

**Files:**
- Create: `src/pages/admin/AdminUsagePage.vue`
- Modify: `src/router/routes.js`, `src/services/rhizome/client.js`, `test/msw/handlers.js`
- Test: `test/pages/admin/AdminUsagePage.spec.js`

**Interfaces:**
- Produces (client): `costs() -> GET /api/cost` (`{ total, total_calls, today, by_module: [{ module, calls, cost }], by_model, daily_totals: [{ date, cost, calls }], budget }`).
- Page: **Today**: "${today} of ${budget}" with a `q-linear-progress` at `today / budget` (capped at 1), colored negative over 0.9. **Last 30 days**: total and calls; a bar per day from `daily_totals`, oldest first, each with a `q-tooltip` of date, cost, and calls. **By module**: a table of module, calls, and cost, highest first. Amounts are formatted with `Intl.NumberFormat(locale, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })`, and under $0.01 as "< $0.01". A budget of 0 or null shows "No daily budget set". The page reads on open and when the window gains focus; it does not poll.

- [ ] **Step 1: Write the failing tests**: `it('shows today against the budget')`; `it('marks a day nearly at its budget')`; `it('lists modules by cost')`; `it('says when no budget is set')`; `it('says the node keeps no usage')` (404).
- [ ] **Step 2: Run** `vtest test/pages/admin/AdminUsagePage.spec.js`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same. Expected: PASS.
- [ ] **Step 5: Commit** `feat(admin): Usage page shows model cost against the budget`.

### Task 10: Whole-feature check

**Files:**
- Modify: `e2e/pwa/admin.spec.js`
- Delete: `src/pages/admin/AdminSoonPage.vue` (no route uses it now)

- [ ] **Step 1: Add e2e tests** against the real node: `test('an administrator moves between the admin pages from the side list')` (desktop, visits each page and sees its heading); `test('on a phone, Admin is a list, and each page goes back to it')` (390×740). Run: `npx playwright test e2e/pwa/admin.spec.js --project=pwa --trace off`. Expected: all passed.
- [ ] **Step 2: Screenshots** with a temporary `e2e/pwa/zz-shot.spec.js` of every page in light 900, dark 900, and light 390, saved to the scratchpad; read each for clipped text, low contrast, and translucent surfaces, fix what shows, and delete the spec.
- [ ] **Step 3: Run** `vtest` and the lint command. Expected: every test passes; eslint is clean.
- [ ] **Step 4: Commit** `test(admin): the admin pages end to end`.
