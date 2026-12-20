import { ref } from 'vue'
import changelog from 'src/changelog.json'
import { buildUnreleasedRelease } from 'src/utils/unreleased-changelog.js'

/** The running version, from package.json at build time (quasar.config.js). */
export const APP_VERSION = process.env.APP_VERSION || '0.0.0'

/** Where the last version whose changes the person has seen is kept. */
export const LAST_SEEN_KEY = 'jot.changelog.lastSeen'

const parse = (version) => String(version).split('.').map((n) => parseInt(n, 10) || 0)

/** -1, 0 or 1 as `a` is older than, the same as, or newer than `b`. */
export function compareVersions (a, b) {
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff) return diff < 0 ? -1 : 1
  }
  return 0
}

/** The releases in src/changelog.json (or `list`), newest first. */
export function releases (list = changelog.releases) {
  return [...list].sort((a, b) => compareVersions(b.version, a.version))
}

/** The releases newer than `version`; every release when there is none. */
export function releasesSince (version, list) {
  return releases(list).filter((r) => !version || compareVersions(r.version, version) > 0)
}

/** The version last marked seen, or null when none is recorded or storage is unavailable. */
export function lastSeenVersion () {
  try {
    return globalThis.localStorage.getItem(LAST_SEEN_KEY)
  } catch {
    return null
  }
}

/** Records the running version as seen. Best-effort. */
export function markSeen () {
  try {
    globalThis.localStorage.setItem(LAST_SEEN_KEY, APP_VERSION)
  } catch {}
}

// The version last seen when this page loaded. Opening What's new marks the
// running version seen at once, so later opens in this page load read this
// to keep marking what is new since the last update.
let atLoad

/** The version last seen before this page load marked anything; null for none. */
export function seenAtLoad () {
  if (atLoad === undefined) atLoad = lastSeenVersion()
  return atLoad
}

/** For tests: reads storage again on the next `seenAtLoad()`. */
export function forgetSeenAtLoad () {
  atLoad = undefined
}

/**
 * Whether this load follows an update with releases the person hasn't seen,
 * and `enabled` (their setting) wants them shown. A first-ever load records
 * the running version instead, so a newcomer is never greeted with the
 * changelog; so does a load where storage can't be read, which then never
 * opens it.
 */
export function shouldShowAfterUpdate (enabled, list) {
  const seen = seenAtLoad()
  if (!seen) {
    markSeen()
    atLoad = APP_VERSION
    return false
  }
  return Boolean(enabled) && releasesSince(seen, list).length > 0
}

// The entries waiting in changelog/unreleased/, shown as one release at the
// top of What's new. Loaded only when SHOW_UNRELEASED is set at build time
// (always on the dev server, opt-in for a preview build): the build swaps it
// for a literal, so a release build sees `if (false)` and leaves the files out.
const waiting = ref([])

if (process.env.SHOW_UNRELEASED) {
  const files = import.meta.glob('../../changelog/unreleased/*.json', { import: 'default' })
  Promise.all(Object.keys(files).sort().map((name) => files[name]()))
    .then((entries) => { waiting.value = entries })
    .catch(() => {})
}

/**
 * The waiting entries as the release the next collect would make, or null.
 * `entries` replaces those files, for tests. Kept apart from `releases()`, so
 * the after-update check only ever counts real releases.
 */
export function unreleasedRelease (entries = waiting.value) {
  return buildUnreleasedRelease(entries, APP_VERSION)
}
