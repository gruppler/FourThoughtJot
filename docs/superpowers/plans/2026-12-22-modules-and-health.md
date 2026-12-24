# Jot Modules and Health Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let other Rhizome applications add their own pages to Jot, with a guided Health page for Self-Health as the first.

**Architecture:** The chat store and page become a factory and a component that take a backend, so Iris and the Nurse share them. A module is a folder with routes, navigation, text, and a probe; its API uses Jot's existing requester with a path prefix. Health's rules (what to suggest, how to compare a prediction, when to approve a reading) are pure functions, and its pages only show their results.

**Tech Stack:** Vue 3, Quasar 2, Pinia, vue-i18n, Vitest with msw, Playwright. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-22-modules-and-health-design.md`

## Global Constraints

- Self-Health and Rhizome are not changed. The prefix is `/apps/self-health`.
- The Nurse's conversation ID is `jot-health-conversation`.
- Oxford commas everywhere. The Health page never says "trackable", "stake", "verity", or "protocol", except on Jot's existing cards.
- Every model run follows a tap. Nothing runs on page load.
- Device storage holds only hidden proposal IDs, answered prediction IDs, current run IDs, and the date of the last story run.
- Backgrounds over the page texture are opaque (`--jot-surface*`); touch targets are 44 px; icons come from `src/icons.js`.
- Unit tests run with `vtest <files>`, never local Vitest.
- Work happens on `feat/modules-health` in `.worktrees/modules-health`. Nothing is pushed or deployed.

## Review Focus

- A proxy without the `/apps/` rule answers the probe with Jot's own page and status 200: Health must stay hidden (Task 3).
- The Nurse records a different number than the one typed (62 as 26, or two readings): nothing is approved, and the proposal is shown (Task 5).
- A trackable's value is text or missing, or a prediction's outcome has no reading before it was made: the page still shows, and says what is missing (Tasks 5 and 7).
- Someone signs out, or another account signs in, while a Nurse run is under way: no result or proposal shows for the next account (Tasks 1 and 5).
- Self-Health's time stamps have no timezone (`datetime('now')`-style local strings) next to ones that do: ordering and "newer than the report" stay right (Task 5).

---

### Task 1: Chat stores that take a backend

**Files:** Modify `src/stores/chat.js`, `src/stores/chat-documents.js`. Test: `test/stores/chat-backend.spec.js`.

**Interfaces — Produces:**
- `createChatStore(id, { api: () => client, socketPath: string })` returns a Pinia `useStore`. `client` has the chat methods of `createClient` under the same names. `useChatStore = createChatStore('chat', { api: useRhizome, socketPath: '/ws/chat/' })`.
- `createDocumentsStore(id, { api: () => client })`, and `useChatDocumentsStore` as its use for Iris.

- [ ] Write the failing test: a second store made with a fake backend sends to that backend, opens its socket at `/ws/nurse/<run>` under the prefix, and shares no state with `useChatStore`; `reset()` during its run drops the answer.
- [ ] Run `vtest test/stores/chat-backend.spec.js`; expect "createChatStore is not a function".
- [ ] Implement: replace each `useRhizome()` inside the stores with `api()`, and build `socketUrl` from `socketPath`.
- [ ] Run `vtest test/stores`; expect all to pass, with `chat.spec.js` and `chat-documents.spec.js` unchanged.

### Task 2: One conversation component

**Files:** Create `src/composables/conversation.js`, `src/components/ChatConversation.vue`. Modify `src/pages/ChatPage.vue`, `src/components/{StakeProposal,ChatDocuments,ChatRecorder,ChatReferences}.vue`. Test: `test/components/ChatConversation.spec.js`.

**Interfaces — Produces:**
- `provideConversation({ chat, documents, name, features })` and `useConversation()`, which returns Iris's when nothing is provided. `name` is a ref. `features` is `{ commands: boolean, references: boolean }`.
- `<ChatConversation :title place-key :allowed>` with slots `empty`, `not-allowed`, `before-composer`, and `proposals-extra`.

- [ ] Write the failing test: with a provided conversation named Nurse and `features` off, the page shows "Message Nurse" and no `chat-commands-open` or `chat-reference-open`.
- [ ] Run it; expect the missing component to fail it.
- [ ] Move the page's template, logic, and styles into the component. `ChatPage` keeps the route page and still exports `threadPrompt`.
- [ ] Run `vtest test/pages/ChatPage.spec.js test/components test/stores`; expect all to pass with existing specs unchanged.
- [ ] Commit: `refactor(chat): let another agent use the conversation`.

### Task 3: The module seam

**Files:** Modify `src/services/rhizome/client.js`, `src/services/rhizome/index.js`, `src/router/{index,routes}.js`, `src/layouts/AppLayout.vue`, `src/stores/reset-on-session.js`, `src/i18n/index.js`. Create `src/modules/index.js`, `src/stores/modules.js`. Test: `test/stores/modules.spec.js`, plus cases in `client.spec.js`, `guards.spec.js`, and `AppLayout.spec.js`.

**Interfaces — Produces:**
- `createRequester({ transport, getCsrf, getEpoch, refreshCsrf, prefix = '' })` returns `{ get, post, put, del, upload }`; `createClient(options)` uses it. `useRequester(prefix)` returns one on the install's transport.
- `MODULES`: `[{ id, prefix, nav: { to, icon, label }, routes, messages, probe(session): Promise<boolean>, reset() }]`.
- `useModulesStore()`: `{ available, load(), supports(id): Promise<boolean>, has(id): boolean, hide(id), reset() }`.

- [ ] Write failing tests: a prefixed requester calls `/apps/x/api/y` with the CSRF header and retries once after a CSRF refusal; `has()` is false before `load()`; a definite no is kept, and a network failure is asked again; the guard sends an unavailable module's route to `/`; navigation shows the module after Ask Iris only when available; a changed speaker clears it.
- [ ] Run them; expect failures for the missing exports.
- [ ] Implement.
- [ ] Run `vtest test/services test/stores test/router test/layouts`; expect a pass.
- [ ] Commit: `feat(modules): a seam for other Rhizome apps`.

### Task 4: Serving `/apps/`

**Files:** Modify `deploy/{serve.mjs,nginx.conf,Caddyfile}`, `quasar.config.js`, `.env-template`, `src-pwa/custom-service-worker.js`, `README.md`. Test: `test/deploy/serve-proxy.spec.js`, `test/deploy/configs.spec.js`, `test/pwa/service-worker.spec.js`, `test/config/quasar-config.spec.js`.

**Interfaces — Produces:** `config().apps`: `Map<name, URL>`, from `JOT_APPS="name=url,name=url"`; `createHandler({ apps })`.

- [ ] Write failing tests: `/apps/self-health/api/x?y=1` reaches the app as `/api/x?y=1`, with `Host` set to the public host and the three forwarded headers; a websocket upgrade does too; `/apps/other/` answers 404 and not the app shell; a bad `JOT_APPS` entry throws, naming it; the service worker's denylist includes `/apps/`.
- [ ] Run them; expect failures.
- [ ] Implement. The README states the three requirements: accounts on, the node's own ledger, and gunicorn with one worker and several threads.
- [ ] Run `vtest test/deploy test/pwa test/config`; expect a pass.
- [ ] Commit: `feat(deploy): serve other Rhizome apps under /apps/`.

### Task 5: Health's API and rules

**Files:** Create `src/modules/health/{index,api,rules}.js`, `src/modules/health/stores/{health,nurse}.js`. Test: `test/modules/health/{api,rules,health-store}.spec.js`, `test/msw/self-health.js`.

**Interfaces — Produces:**
- `useHealthApi()`: `account()`, `state()`, `definitions()`, `createDefinition()`, `entries(query)`, `history(tag)`, `reports()`, `report(filename)`, `retryReport(filename)`, `versions()`, `document(version)`, `review(action, version, expected_active)`, `restore(version, expected_active)`, `run(agent, body)`, `status(agent, id)`, `cancel(agent, id)`, and the Nurse's chat methods under the chat store's names.
- `rules.js`, all pure: `when(stamp): number`; `openQuestions(report, entries)`; `duePredictions(entries, answered, now)`; `compare(prediction, outcomePoints, actionPoints)`; `matchingReading(before, after, tag, value, now)`; `nextStep(facts, now)`; `trends(definitions, entries)`.
- `useHealthStore()`: page data by section (`{ data, loading, error }` each), `load(section)`, `saveReading(tag, value)`, `answerPrediction(prediction, answer)`, `startRun(agent, body)`, `hideProposal(id)`, and `reset()`.

- [ ] Write failing tests for each rule with the spec's values: three days of records gives `doctor`; a report, seven days, and an empty case study gives `story`; a draft wins over everything; a story run 13 days ago suppresses `story`, and 14 days ago does not; `compare` returns nulls where a reading is missing; `matchingReading` refuses two new readings, another tag, and another value, and accepts a matching one from today when nothing is new.
- [ ] Write failing store tests: two `saveReading` calls run one after the other; a mismatch approves nothing; a session reset during a run approves nothing; a failed section leaves the others loaded.
- [ ] Run them; expect failures for the missing modules.
- [ ] Implement. The probe is `GET /api/account` under the prefix, compared by account ID.
- [ ] Run `vtest test/modules`; expect a pass.

### Task 6: The Health page

**Files:** Create `src/modules/health/pages/{HealthPage,NursePage,TrendPage,TrendsPage}.vue`, `src/modules/health/components/{ReadingField,ReadingProposal,TrendChart,AgentsUnavailable,HealthSection}.vue`, `src/modules/health/i18n.js`, `changelog/unreleased/health.json`. Test: `test/modules/health/{HealthPage,TrendChart,ReadingField}.spec.js`.

**Interfaces — Consumes:** Tasks 1, 2, 3, and 5.

- [ ] Write failing tests: a first visit shows the field, three suggestions, and Mood, Stress, Weight, and Heart rate, and no other section; loading the page sends no write; saving 62 shows "Saving…" and then clears; a failure keeps 62 with Retry; with private processing off, the switch replaces the field and stays off; the page's text contains none of the four banned words; the chart draws no line across an aggregation of `none` with display `dots`.
- [ ] Run them; expect failures.
- [ ] Implement, following `docs/ui-style-guide.md`.
- [ ] Run `vtest test/modules test/style test/i18n` and `yarn changelog:check`; expect a pass.
- [ ] Commit: `feat(health): a page for your health, with the Nurse`.

### Task 7: Reports, checks, and next steps

**Files:** Create `src/modules/health/pages/ReportsPage.vue`, `src/modules/health/components/{PredictionCheck,NextStep,ReportQuestions}.vue`. Modify `HealthPage.vue`. Test: `test/modules/health/{ReportsPage,PredictionCheck,NextStep}.spec.js`.

- [ ] Write failing tests: a due prediction reads "Fiber at 30 g → weight down about 2 lb" and never "more" or "less"; answering sends one Nurse run naming the dates, amount, and answer, and hides the card; a missing outcome says so and offers a field; at most three show; Next step shows one suggestion; a report with a failed save offers Retry saving.
- [ ] Run them; expect failures. Implement. Run `vtest test/modules`; expect a pass.
- [ ] Commit: `feat(health): the Doctor's reports, and what came of them`.

### Task 8: The story

**Files:** Create `src/modules/health/pages/StoryPage.vue`. Test: `test/modules/health/StoryPage.spec.js`.

- [ ] Write failing tests: a draft shows its change log above the text, with Approve and Dismiss; Dismiss asks first; Approve sends `version` and `expected_active`; a 400 reloads and says it changed elsewhere; an empty baseline offers "Tell your story so far" instead of a blank page.
- [ ] Run them; expect failures. Implement. Run `vtest test/modules`; expect a pass.
- [ ] Commit: `feat(health): your story, written by the Specialist`.

### Task 9: The real thing

**Files:** Create `e2e/fixtures/self-health.js`, `e2e/fixtures/seed-health.py`, `e2e/pwa/health.spec.js`.

- [ ] Start a throwaway Self-Health with the throwaway node's `HOME`, account store, and ledger; skip when `SELF_HEALTH_DIR` (default `../self-health`) is absent. Refuse to start if `HOME` is not the temporary one.
- [ ] Test: the tab appears; seeded readings chart; a due prediction shows; a member's page shows none of the administrator's records; without Self-Health the tab is absent.
- [ ] Run `yarn e2e e2e/pwa/health.spec.js`, then the full `vtest`, `yarn lint`, and `yarn build:pwa`.
- [ ] Take light, dark, and phone screenshots, and fix what they show.
- [ ] Have a fresh reviewer check the whole branch.
