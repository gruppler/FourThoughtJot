# Changelog, releases and Check for updates

Approved 2026-12-18. Part of getting Jot ready for its first release (1.0.0).

## Why

Jot is about to have users beyond this node. They need to know what changed when the app updates, and to know which version they run. Releases need a number and a record, the way PTN-Ninja does it.

## Goals

- Every change people will notice brings its own changelog entry, written with the change, so branches never conflict over the changelog or the version.
- A release collects the waiting entries into `src/changelog.json` and bumps `package.json`.
- After an update, Jot shows what's new since the version the person last saw. A setting turns that off.
- Settings shows the running version, a What's new button, and Check for updates.

## Non-goals

- Pushing, GitHub releases, or a PR check: Jot is never pushed.
- Showing unreleased entries in the dev server's What's new (PTN-Ninja has it; Jot is run from deployed builds).
- The LLM draft prompt (`--prompt`, `--from-file`) of PTN-Ninja's script.
- A separate extension changelog. The extension shares `package.json`'s version, so a release numbers both, and `yarn extension` publishes the released version.

## Approaches

1. **Port PTN-Ninja's system (chosen).** Entry files in `changelog/unreleased/`, a script that checks, previews, collects and releases, and a What's new dialog. Known to work, and the user asked for it.
2. Generate the changelog from commit messages. Commit subjects here describe code, not what a person notices, and would need rewriting at release time anyway.
3. A hand-edited `CHANGELOG.md`. Conflicts between branches, and the app can't read it.

## Design

- **Entries:** `changelog/unreleased/<name>.json` = `{ bump: patch|minor|major, changes: [{ type: added|changed|fixed|removed, description }], deploy?: string|string[] }`. Rules in `changelog/unreleased/README.md`, adapted from PTN-Ninja, and repeated briefly in a new `CLAUDE.md` so agents write entries.
- **Script:** `scripts/changelog.mjs` with `--show`, `--check`, `--unreleased`, `--collect [--dry-run] [--version x.y.z]`, `--release [--dry-run]`. Release refuses off `dev`, with a dirty tree other than the collected files, or with entries waiting; it commits `release: vX.Y.Z`, tags `vX.Y.Z`, and fast-forwards `main`. It prints `yarn deploy:pwa` as the next step and pushes nothing. `yarn changelog:*` scripts run it.
- **Build:** `quasar.config.js` passes `APP_VERSION` from `package.json` in `build.env`.
- **App:** `src/utils/changelog.js` holds the version, version comparison, releases newest first, and the last-seen version in `localStorage` (`jot.changelog.lastSeen`). A first-ever load records the running version and shows nothing.
- **What's new dialog:** releases newest first, those newer than the last-seen version marked New, each change with its type's icon and inline Markdown. Opening it marks the running version seen.
- **After an update:** the layout opens the dialog once when there are unseen releases and the setting `whatsNewAfterUpdate` (default on, in the settings store) is on.
- **About card in Settings:** "FourThought Jot 0.0.38", the What's new button, the after-update toggle, and Check for updates (only where a service worker is registered). The check calls a new `checkForUpdate()` in `src/services/app-update.js`: it returns `ready` when a version is already waiting, `found` when one is now downloading or waiting (the existing Reload banner then appears), `current` when there is none, and `unsupported` without a registration. The card shows the outcome as a status line; a failure shows an error line.

## Left to the builder

Icons, wording, and layout details, following `docs/ui-style-guide.md`.
