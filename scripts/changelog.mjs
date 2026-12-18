#!/usr/bin/env node
// Changelog entries and releases, after PTN-Ninja's scripts/changelog.mjs.
//
// Every change people will notice brings its own entry file in
// changelog/unreleased/ (format and rules: changelog/unreleased/README.md).
// A release collects them into src/changelog.json, which the app's What's new
// dialog reads, and bumps package.json. No change edits those two files, so
// branches never conflict over them.
//
//   yarn changelog:show                     the version and the latest release
//   yarn changelog:check                    validate every entry file
//   yarn changelog:unreleased               preview the next release, and list
//                                           the commits since the last release
//   yarn changelog:collect [--dry-run] [--version x.y.z]
//                                           entries -> one release, then delete
//                                           the entry files
//   yarn changelog:release [--dry-run]      commit the collected release on dev,
//                                           tag vX.Y.Z and fast-forward main
//
// Jot is never pushed: --release stops after the local steps and prints the
// deploy command.

import { execFileSync } from 'node:child_process'
import { readdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGE_PATH = join(ROOT, 'package.json')
const CHANGELOG_PATH = join(ROOT, 'src', 'changelog.json')
const ENTRIES_DIR = join(ROOT, 'changelog', 'unreleased')
const ENTRIES_PATH = 'changelog/unreleased'
const RELEASE_FILES = ['package.json', 'src/changelog.json']

const CHANGE_TYPES = ['added', 'changed', 'fixed', 'removed']
const BUMPS = ['patch', 'minor', 'major']
const ENTRY_KEYS = ['bump', 'changes', 'deploy']

const isValidVersion = (version) => /^\d+\.\d+\.\d+$/.test(String(version ?? '').trim())

export function bumpVersion (current, bump) {
  const [major, minor, patch] = String(current).split('.').map((n) => parseInt(n, 10) || 0)
  if (bump === 'major') return `${major + 1}.0.0`
  if (bump === 'minor') return `${major}.${minor + 1}.0`
  return `${major}.${minor}.${patch + 1}`
}

function normalizeChange (raw, index) {
  const where = `changes[${index}]`
  if (!raw || typeof raw !== 'object') throw new Error(`${where} must be an object.`)
  const type = String(raw.type ?? '').trim().toLowerCase()
  if (!CHANGE_TYPES.includes(type)) throw new Error(`${where}.type must be one of: ${CHANGE_TYPES.join(', ')}.`)
  const description = String(raw.description ?? '').trim()
  if (!description) throw new Error(`${where}.description is required.`)
  return { type, description }
}

/**
 * One entry file's parsed JSON, checked. Throws with the file's name;
 * returns `{ name, bump, changes, deploy }` with `deploy` always a list.
 * An entry carries a bump, never a version: the release picks the number.
 */
export function validateEntry (raw, name) {
  const fail = (message) => { throw new Error(`${name}: ${message}`) }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('must be a JSON object.')
  if ('version' in raw) fail('has a "version"; an entry carries a "bump" and the release picks the number.')
  const unknown = Object.keys(raw).filter((key) => !ENTRY_KEYS.includes(key))
  if (unknown.length) fail(`unknown key(s): ${unknown.join(', ')} (allowed: ${ENTRY_KEYS.join(', ')}).`)
  const bump = String(raw.bump ?? '').trim().toLowerCase()
  if (!BUMPS.includes(bump)) fail(`"bump" must be one of: ${BUMPS.join(', ')}.`)
  if (!Array.isArray(raw.changes) || !raw.changes.length) fail('needs a non-empty "changes" array.')
  let changes
  try {
    changes = raw.changes.map(normalizeChange)
  } catch (error) {
    fail(error.message)
  }
  const steps = raw.deploy == null ? [] : [].concat(raw.deploy)
  const deploy = steps.map((step, index) => {
    if (typeof step !== 'string' || !step.trim()) fail(`deploy[${index}] must be a non-empty sentence for whoever deploys.`)
    return step.trim()
  })
  return { name, bump, changes, deploy }
}

/** Unix time of the commit that added `file`, so entries collect in the order they landed. */
function landedAt (dir, file) {
  try {
    const times = execFileSync('git', ['log', '--diff-filter=A', '--format=%ct', '--', file], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
      .split('\n').filter(Boolean)
    return times.length ? Number(times[times.length - 1]) : Infinity
  } catch {
    return Infinity
  }
}

/** Every entry in `dir`, checked, oldest first. Reports every bad file at once. */
export async function readEntries (dir = ENTRIES_DIR) {
  let names
  try {
    names = (await readdir(dir)).filter((name) => name.endsWith('.json')).sort()
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  const entries = []
  const problems = []
  for (const name of names) {
    let parsed
    try {
      parsed = JSON.parse(await readFile(join(dir, name), 'utf8'))
    } catch (error) {
      problems.push(`${name}: not valid JSON (${error.message}). A raw double quote inside a description is a common cause: use 'single' or “curly” quotes.`)
      continue
    }
    try {
      entries.push({ ...validateEntry(parsed, name), landed: landedAt(dir, name) })
    } catch (error) {
      problems.push(error.message)
    }
  }
  if (problems.length) throw new Error(`Changelog entries in ${ENTRIES_PATH}/ need fixing:\n  ${problems.sort().join('\n  ')}`)
  return entries.sort((a, b) => a.landed - b.landed || a.name.localeCompare(b.name))
    .map(({ landed, ...entry }) => entry)
}

/**
 * Entries combined into one release: the largest bump sets the version unless
 * `version` pins it, and changes run added, changed, fixed, removed, each in
 * the order the entries landed.
 */
export function combineEntries (entries, currentVersion, version) {
  if (!entries.length) throw new Error(`No changelog entries in ${ENTRIES_PATH}/ to collect.`)
  if (version != null && !isValidVersion(version)) throw new Error(`Invalid version: "${version}" (expected x.y.z).`)
  const bump = entries.reduce((largest, entry) => (BUMPS.indexOf(entry.bump) > BUMPS.indexOf(largest) ? entry.bump : largest), 'patch')
  const rank = (change) => CHANGE_TYPES.indexOf(change.type)
  return {
    version: version ? version.trim() : bumpVersion(currentVersion, bump),
    bump,
    changes: entries.flatMap((entry) => entry.changes).sort((a, b) => rank(a) - rank(b)),
    deploy: entries.flatMap((entry) => entry.deploy.map((step) => ({ entry: entry.name, step })))
  }
}

/** The changelog with `release` first, replacing any release with the same version. */
/**
 * The paths in `git status --porcelain -z` output. Each record is two status
 * letters, a space and the path; a rename's record is followed by its old path.
 */
export function porcelainPaths (output) {
  const records = output.split('\0')
  const paths = []
  for (let i = 0; i < records.length; i++) {
    if (!records[i]) continue
    paths.push(records[i].slice(3))
    if (/^[RC]/.test(records[i])) i++
  }
  return paths
}

export function addRelease (changelog, release) {
  const others = (changelog?.releases ?? []).filter((r) => r.version !== release.version)
  return { ...changelog, releases: [release, ...others] }
}

// ---------------------------------------------------------------- the CLI

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const readJSON = async (file) => JSON.parse(await readFile(file, 'utf8'))
const formatChange = (change) => `  [${change.type}] ${change.description}`

function today () {
  const now = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

async function setPackageVersion (version) {
  const text = await readFile(PACKAGE_PATH, 'utf8')
  await writeFile(PACKAGE_PATH, text.replace(/("version":\s*)"[^"]*"/, `$1"${version}"`))
}

function printRelease (release) {
  console.log(`${release.version} (${release.bump ?? release.date}):`)
  release.changes.forEach((change) => console.log(formatChange(change)))
}

async function show () {
  const pkg = await readJSON(PACKAGE_PATH)
  const [latest] = (await readJSON(CHANGELOG_PATH)).releases
  console.log(`Version: ${pkg.version}`)
  if (latest) printRelease(latest)
  else console.log('No releases yet.')
}

async function unreleased () {
  const pkg = await readJSON(PACKAGE_PATH)
  const entries = await readEntries()
  if (entries.length) printRelease(combineEntries(entries, pkg.version))
  else console.log(`No entries waiting in ${ENTRIES_PATH}/.`)
  let since
  try {
    since = git('describe', '--tags', '--abbrev=0', '--match', 'v*')
  } catch {
    console.log('\nNo release tag yet, so there are no commits to compare.')
    return
  }
  const commits = git('log', '--no-merges', '--format=%h %s', `${since}..HEAD`)
  console.log(`\nCommits since ${since} (most need no entry; check the noticeable ones have one):`)
  console.log(commits || '  none')
}

async function collect ({ dryRun, version }) {
  const pkg = await readJSON(PACKAGE_PATH)
  const entries = await readEntries()
  const release = combineEntries(entries, pkg.version, version)
  printRelease(release)
  release.deploy.forEach(({ entry, step }) => console.log(`  deploy (${entry}): ${step}`))
  if (dryRun) return console.log('\n--dry-run: nothing written.')
  const changelog = await readJSON(CHANGELOG_PATH)
  const next = addRelease(changelog, { version: release.version, date: today(), changes: release.changes })
  await writeFile(CHANGELOG_PATH, `${JSON.stringify(next, null, 2)}\n`)
  await setPackageVersion(release.version)
  await Promise.all(entries.map((entry) => unlink(join(ENTRIES_DIR, entry.name))))
  console.log(`\nCollected ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} into ${release.version}. Review src/changelog.json, then: yarn changelog:release`)
}

async function release ({ dryRun }) {
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD')
  if (branch !== 'dev') throw new Error(`Releases are cut from dev; this is ${branch}.`)
  if ((await readEntries()).length) throw new Error(`Entries are still waiting in ${ENTRIES_PATH}/: run yarn changelog:collect first.`)
  const { version } = await readJSON(PACKAGE_PATH)
  const [latest] = (await readJSON(CHANGELOG_PATH)).releases
  if (latest?.version !== version) throw new Error(`package.json is at ${version} but the latest release in src/changelog.json is ${latest?.version ?? 'none'}: collect first.`)
  const tag = `v${version}`
  if (git('tag', '--list', tag)) throw new Error(`${tag} already exists.`)

  // Untrimmed: a record can start with a space (an unstaged change).
  const dirty = porcelainPaths(execFileSync('git', ['status', '--porcelain', '-z'], { cwd: ROOT, encoding: 'utf8' }))
  const stray = dirty.filter((file) => !RELEASE_FILES.includes(file) && !file.startsWith(`${ENTRIES_PATH}/`))
  if (stray.length) throw new Error(`Commit or discard these first: ${stray.join(', ')}`)

  const steps = [
    ...(dirty.length ? [['add', '-A', '--', ...RELEASE_FILES, ENTRIES_PATH], ['commit', '-m', `release: ${tag}`]] : []),
    ['tag', '-a', tag, '-m', `FourThought Jot ${version}`],
    ['checkout', '-q', 'main'],
    ['merge', '-q', '--ff-only', 'dev'],
    ['checkout', '-q', 'dev']
  ]
  for (const step of steps) {
    console.log(`git ${step.join(' ')}`)
    if (!dryRun) git(...step)
  }
  console.log(dryRun ? '\n--dry-run: nothing run.' : `\nReleased ${tag} locally. Next: yarn deploy:pwa`)
}

async function main (args) {
  const value = (flag) => { const i = args.indexOf(flag); return i < 0 ? undefined : args[i + 1] }
  const dryRun = args.includes('--dry-run')
  if (args.includes('--check')) {
    const entries = await readEntries()
    return console.log(`${entries.length} entr${entries.length === 1 ? 'y' : 'ies'} OK.`)
  }
  if (args.includes('--unreleased')) return unreleased()
  if (args.includes('--collect')) return collect({ dryRun, version: value('--version') })
  if (args.includes('--release')) return release({ dryRun })
  return show()
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message)
    process.exit(1)
  })
}
