# Changelog entries

Every change that people using Jot will notice brings its own entry here: a JSON file added in the same commit. Not every commit needs one, and one file can list several changes. At release time `yarn changelog:collect` combines the waiting entries into one release in `src/changelog.json`, which the app's What's new dialog shows. It also bumps `package.json` and deletes the files.

Nobody edits `src/changelog.json` or the version alongside a change, so two branches never conflict over them.

## Format

Name the file after the change or its branch, such as `reference-search.json`:

```json
{
  "bump": "minor",
  "changes": [
    {
      "type": "added",
      "description": "The composer's reference field finds thoughts by their words."
    }
  ],
  "deploy": "Restart the Rhizome node too."
}
```

- `bump`: `patch` for fixes and small refinements (the default when unsure), `minor` for a capability people will notice as new, `major` for breaking changes. The release takes the largest bump among its entries.
- `changes`: one item per line people will read in What's new.
  - `type`: `added`, `changed`, `fixed`, or `removed`.
  - `description`: the change in plain language, not code. No raw double quotes: use 'single' or “curly” quotes. What's new shows inline Markdown: `code`, `**bold**`, `*italic*`. No links, headings, or lists.
  - **Keep it short:** one sentence, about 20 words, saying what people will notice. Leave out how it works and why it changed, and give one example at most.
- `deploy` (optional): a sentence, or a list of them, for whoever deploys, naming steps beyond `yarn deploy:pwa`. Printed at collect time, never shown to people.

## Rules

- **A fix to something not yet released needs no entry:** people never saw the bug. If the fix changes what the feature does, edit that feature's entry instead.
- **No user-facing change** (tests, refactors, docs, deploy configs): no file.

## Commands

- `yarn changelog:check`: validate every entry file.
- `yarn changelog:unreleased`: preview the next release, and list the commits since the last release tag, to check that the noticeable ones have an entry.
- `yarn changelog:collect`: write the release and delete the entries (`--dry-run` to preview, `--version x.y.z` to pin the number). To redo it, restore the files first: `git checkout -- src/changelog.json package.json changelog/unreleased`.
- `yarn changelog:release`: on `dev`, commit the collected release, tag `vX.Y.Z`, and fast-forward `main`. It refuses while entries are waiting, and pushes nothing. Then run `yarn deploy:pwa`.
