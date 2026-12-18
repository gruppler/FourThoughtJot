# Changelog, releases and Check for updates Implementation Plan

> Executed natively (one session), TDD per task, full `vtest` and lint at the end.

**Goal:** Changelog entries, a release script, a What's new dialog, and an About card with Check for updates.

**Spec:** docs/superpowers/specs/2026-12-18-changelog-updates-design.md

## Global Constraints

- Coverage threshold is 100% for `src/**` (vitest.config.mjs); `scripts/` is outside it but gets tests for its exported functions.
- UI copy goes through `t()` with keys in `src/i18n/en-US/index.js`.
- Opaque surfaces over the page texture (no translucent backgrounds).
- Changelog entry rules as in PTN-Ninja: one sentence, about 20 words, plain language, no raw double quotes.

## Review Focus

1. No `localStorage` (private mode, extension contexts): the app must not throw; nothing auto-opens.
2. First-ever load: record the version, never greet a new person with the changelog.
3. An empty `src/changelog.json` (until 1.0.0): dialog says there are no releases yet; nothing auto-opens.
4. Check for updates while an update is already waiting: say so, don't report "up to date".
5. `--release` with entries still waiting or on the wrong branch: refuse and change nothing.

### Task 1: Changelog script and entries

**Files:** Create `scripts/changelog.mjs`, `changelog/unreleased/README.md`, `src/changelog.json` (`{"releases": []}`), `CLAUDE.md`, `test/scripts/changelog.spec.js`. Modify `package.json` scripts, README.

**Produces:** `validateEntry(raw, name)`, `readEntries(dir)`, `combineEntries(entries, currentVersion, version?)`, `bumpVersion(v, bump)`, `addRelease(changelog, release)`.

- Tests: a valid entry normalizes; a `version` key, unknown key, bad bump, empty changes, bad type each throw naming the file; combine takes the largest bump, orders added→changed→fixed→removed, honours a pinned version; `addRelease` puts the release first and replaces a same-version one.
- CLI: `--show`, `--check`, `--unreleased`, `--collect [--dry-run] [--version]`, `--release [--dry-run]` (dev only, clean apart from the release files, no waiting entries; commit, tag, ff main; no push).

### Task 2: App changelog utilities

**Files:** Create `src/utils/changelog.js`, `test/utils/changelog.spec.js`. Modify `quasar.config.js` (`build.env.APP_VERSION`).

**Produces:** `APP_VERSION`, `compareVersions(a, b)`, `releases(list?)`, `lastSeenVersion()`, `markSeen()`, `releasesSince(version, list?)`, `shouldShowAfterUpdate(enabled, list?)`.

### Task 3: What's new dialog, setting, auto-open

**Files:** Create `src/components/WhatsNewDialog.vue` + spec. Modify `src/stores/settings.js` (`whatsNewAfterUpdate`, `setWhatsNewAfterUpdate`) + spec, `src/layouts/AppLayout.vue` + spec.

### Task 4: About card and Check for updates

**Files:** Create `src/components/AboutCard.vue` + spec. Modify `src/services/app-update.js` (`checkForUpdate()`) + spec, `src/pages/SettingsPage.vue`, i18n.

- `checkForUpdate()` → `'ready' | 'found' | 'current' | 'unsupported'`; rejects when `registration.update()` rejects.

### Task 5: Verify

Lint, full `vtest`, a PWA e2e screenshot of the About card and dialog, an entry file for this work, commit, ff main, deploy.
