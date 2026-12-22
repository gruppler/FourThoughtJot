// The waiting entries in changelog/unreleased/ as one release, the way
// `yarn changelog:collect` (scripts/changelog.mjs, combineEntries) will write
// it: the largest bump sets the next version, and the changes run added,
// changed, fixed, removed. Free of Vite and Vue, so it tests in plain Node.

const BUMPS = ['patch', 'minor', 'major']
const CHANGE_ORDER = ['added', 'changed', 'fixed', 'removed']

const parse = (version) => String(version || '0').split('.').map((n) => parseInt(n, 10) || 0)

/** `current` raised by `bump`: patch, minor or major. */
export function bumpVersion (current, bump) {
  const [major = 0, minor = 0, patch = 0] = parse(current)
  if (bump === 'major') return `${major + 1}.0.0`
  if (bump === 'minor') return `${major}.${minor + 1}.0`
  return `${major}.${minor}.${patch + 1}`
}

/**
 * One release from `entries`, in the order they should list (the collect
 * script uses the order they landed in git, which the browser can't see, so
 * callers sort them by file name), or null when none wait.
 */
export function buildUnreleasedRelease (entries, currentVersion) {
  const valid = (entries || []).filter((entry) => entry && Array.isArray(entry.changes) && entry.changes.length)
  if (!valid.length) return null
  const bump = valid.reduce((largest, entry) => {
    const b = String(entry.bump || '').toLowerCase()
    return BUMPS.indexOf(b) > BUMPS.indexOf(largest) ? b : largest
  }, 'patch')
  const rank = (change) => {
    const i = CHANGE_ORDER.indexOf(change.type)
    return i === -1 ? CHANGE_ORDER.length : i
  }
  return {
    version: bumpVersion(currentVersion, bump),
    bump,
    unreleased: true,
    changes: valid
      .flatMap((entry) => entry.changes)
      .filter((change) => change && change.description)
      .map((change) => ({ type: change.type, description: change.description }))
      // Array.prototype.sort is stable, so each type keeps the entries' order.
      .sort((a, b) => rank(a) - rank(b))
  }
}

/** The entries in `files`, `{ [file name]: loader }` as `import.meta.glob` gives them, by file name. */
export const loadEntries = (files) => Promise.all(Object.keys(files).sort().map((name) => files[name]()))
