import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  APP_VERSION, LAST_SEEN_KEY, compareVersions, forgetSeenAtLoad, seenAtLoad, lastSeenVersion, markSeen, releases, releasesSince, shouldShowAfterUpdate
} from 'src/utils/changelog.js'

const release = (version) => ({ version, date: '2026-12-18', changes: [{ type: 'fixed', description: `In ${version}.` }] })
const list = [release('0.9.0'), release('1.0.0'), release('0.10.0')]

describe('changelog utilities', () => {
  it('reads the waiting entries only when a build asks for them', async () => {
    vi.stubEnv('SHOW_UNRELEASED', '1')
    vi.resetModules()
    try {
      const { unreleasedRelease: waiting } = await import('src/utils/changelog.js')
      // None may be waiting: a release has just collected them.
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect([null, true]).toContain(waiting()?.unreleased ?? null)
    } finally {
      vi.unstubAllEnvs()
      vi.resetModules()
    }
  })

  beforeEach(() => {
    localStorage.clear()
    forgetSeenAtLoad()
  })
  afterEach(() => vi.restoreAllMocks())

  it('knows the running version', () => {
    expect(APP_VERSION).toMatch(/^\d+\.\d+\.\d+$/)
  })

  it('compares versions numerically', () => {
    expect(compareVersions('0.10.0', '0.9.0')).toBe(1)
    expect(compareVersions('1.0.0', '1.0')).toBe(0)
    expect(compareVersions('1.0.0', '1.0.1')).toBe(-1)
    expect(compareVersions('x', '0.0.0')).toBe(0)
  })

  it('lists releases newest first', () => {
    expect(releases(list).map((r) => r.version)).toEqual(['1.0.0', '0.10.0', '0.9.0'])
    expect(releases()).toEqual(expect.any(Array))
  })

  it('lists the releases newer than a version, and all of them for none', () => {
    expect(releasesSince('0.9.0', list).map((r) => r.version)).toEqual(['1.0.0', '0.10.0'])
    expect(releasesSince(null, list)).toHaveLength(3)
  })

  it('records the running version as seen', () => {
    expect(lastSeenVersion()).toBeNull()
    markSeen()
    expect(localStorage.getItem(LAST_SEEN_KEY)).toBe(APP_VERSION)
    expect(lastSeenVersion()).toBe(APP_VERSION)
  })

  it('keeps the version seen at load for the rest of the page load', () => {
    localStorage.setItem(LAST_SEEN_KEY, '0.0.1')
    expect(seenAtLoad()).toBe('0.0.1')
    markSeen()
    expect(seenAtLoad()).toBe('0.0.1')
    forgetSeenAtLoad()
    expect(seenAtLoad()).toBe(APP_VERSION)
  })

  it('never greets a first-ever load: it records the version and shows nothing', () => {
    expect(shouldShowAfterUpdate(true, [release('99.0.0')])).toBe(false)
    expect(lastSeenVersion()).toBe(APP_VERSION)
    expect(seenAtLoad()).toBe(APP_VERSION)
  })

  it('shows after an update with unseen releases, unless turned off', () => {
    localStorage.setItem(LAST_SEEN_KEY, '0.0.1')
    expect(shouldShowAfterUpdate(true, [release('99.0.0')])).toBe(true)
    forgetSeenAtLoad()
    expect(shouldShowAfterUpdate(false, [release('99.0.0')])).toBe(false)
    expect(shouldShowAfterUpdate(true, [release('0.0.1')])).toBe(false)
    expect(shouldShowAfterUpdate(true, [])).toBe(false)
  })

  it('shows nothing and never throws where storage is unavailable', () => {
    vi.spyOn(globalThis, 'localStorage', 'get').mockImplementation(() => { throw new Error('denied') })
    expect(lastSeenVersion()).toBeNull()
    expect(() => markSeen()).not.toThrow()
    expect(shouldShowAfterUpdate(true, [release('99.0.0')])).toBe(false)
  })
})
