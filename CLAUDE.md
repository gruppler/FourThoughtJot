# FourThought Jot

## Writing style

Always use the Oxford comma: "the feed, the chat, and the composer". This covers everything people read: the app's text, changelog entries, docs, store listings, commit messages, and replies.

## Changelog entries

Every change people using the app will notice brings its own changelog entry: a JSON file in `changelog/unreleased/`, added in the same commit. The format and rules are in `changelog/unreleased/README.md`. A release collects the waiting entries into `src/changelog.json` (`yarn changelog:collect`), so never edit `src/changelog.json` or the `package.json` version alongside a change.

- **Write it with the change**, in plain language, with a `bump` (`patch` unless the change is a new capability). One file lists as many changes as the work needs.
- **Not every commit needs an entry.** A fix to an unreleased change needs none; if it changes what that feature does, edit the feature's entry instead.
- **No user-facing change** (tests, refactors, docs): no file.
- Check entries with `yarn changelog:check`.
