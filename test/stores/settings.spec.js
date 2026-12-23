import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { KEYS, getKV } from 'src/persistence/index.js'
import { useSettingsStore } from 'src/stores/settings.js'

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

const DEFAULTS = { dark: 'auto', defaultTier: 'local', defaultDomain: 'cognicism', openIn: 'panel', confirmStakes: true, thinkFirst: false, whatsNewAfterUpdate: true, autoUpdate: true, nav: 'auto' }

const state = (settings) => ({
  dark: settings.dark,
  defaultTier: settings.defaultTier,
  defaultDomain: settings.defaultDomain,
  openIn: settings.openIn,
  confirmStakes: settings.confirmStakes,
  thinkFirst: settings.thinkFirst,
  whatsNewAfterUpdate: settings.whatsNewAfterUpdate,
  autoUpdate: settings.autoUpdate,
  nav: settings.nav
})

/** A fresh Pinia, as after a page reload. */
function reload () {
  setActivePinia(createPinia())
  return useSettingsStore()
}

describe('useSettingsStore', () => {
  it('starts with the defaults', () => {
    expect(state(useSettingsStore())).toEqual(DEFAULTS)
  })

  it('keeps the defaults when nothing is stored', async () => {
    const settings = useSettingsStore()
    await settings.load()
    expect(state(settings)).toEqual(DEFAULTS)
  })

  it('persists changes and loads them after a reload', async () => {
    const settings = useSettingsStore()
    await settings.load()
    await settings.setDark(true)
    await settings.setDefaults({ tier: 'global', domain: 'health' })
    const stored = { dark: true, defaultTier: 'global', defaultDomain: 'health', openIn: 'panel', confirmStakes: true, thinkFirst: false, whatsNewAfterUpdate: true, autoUpdate: true, nav: 'auto' }
    expect(await getKV().get(KEYS.settings)).toEqual(stored)

    const again = reload()
    await again.load()
    expect(state(again)).toEqual(stored)
  })

  it('loads valid stored fields and ignores invalid ones', async () => {
    await getKV().set(KEYS.settings, { dark: 'sometimes', defaultTier: 'global', defaultDomain: 'astrology' })
    const settings = useSettingsStore()
    await settings.load()
    expect(state(settings)).toEqual({ ...DEFAULTS, defaultTier: 'global' })
  })

  it.each([false, true, 'auto'])('loads a stored dark mode of %j', async (dark) => {
    await getKV().set(KEYS.settings, { dark, defaultDomain: 'art' })
    const settings = useSettingsStore()
    await settings.load()
    expect(state(settings)).toEqual({ ...DEFAULTS, dark, defaultDomain: 'art' })
  })

  it.each([null, 'settings', 42])('ignores a stored value of %j', async (value) => {
    await getKV().set(KEYS.settings, value)
    const settings = useSettingsStore()
    await settings.load()
    expect(state(settings)).toEqual(DEFAULTS)
  })

  it('keeps the defaults when storage fails', async () => {
    vi.spyOn(getKV(), 'get').mockRejectedValue(new Error('IndexedDB is broken'))
    const settings = useSettingsStore()
    await expect(settings.load()).resolves.toBeUndefined()
    expect(state(settings)).toEqual(DEFAULTS)
  })

  it('keeps a change made while loading', async () => {
    await getKV().set(KEYS.settings, { dark: true, defaultTier: 'global' })
    const settings = useSettingsStore()
    const loading = settings.load()
    await settings.setDark(false)
    await loading
    const expected = { ...DEFAULTS, dark: false, defaultTier: 'global' }
    expect(state(settings)).toEqual(expected)
    expect(await getKV().get(KEYS.settings)).toEqual(expected)
  })

  it('does not write back when a change during the load left nothing to apply', async () => {
    await getKV().set(KEYS.settings, { dark: true })
    const settings = useSettingsStore()
    const set = vi.spyOn(getKV(), 'set')
    const loading = settings.load()
    await settings.setDark(false)
    await loading
    expect(set).toHaveBeenCalledTimes(1)
    expect(await getKV().get(KEYS.settings)).toEqual({ ...DEFAULTS, dark: false })
  })

  it('retries after storage throws synchronously', async () => {
    await getKV().set(KEYS.settings, { defaultTier: 'private' })
    const get = vi.spyOn(getKV(), 'get').mockImplementationOnce(() => { throw new Error('closed') })
    const settings = useSettingsStore()
    await expect(settings.load()).resolves.toBeUndefined()
    expect(settings.defaultTier).toBe('local')
    await settings.load()
    expect(settings.defaultTier).toBe('private')
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('tries storage again after a failed load', async () => {
    const get = vi.spyOn(getKV(), 'get').mockRejectedValueOnce(new Error('IndexedDB is broken'))
    await getKV().set(KEYS.settings, { defaultTier: 'private' })
    const settings = useSettingsStore()
    await settings.load()
    expect(settings.defaultTier).toBe('local')
    await settings.load()
    expect(settings.defaultTier).toBe('private')
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('reads storage once for concurrent and later loads', async () => {
    const get = vi.spyOn(getKV(), 'get')
    const settings = useSettingsStore()
    await Promise.all([settings.load(), settings.load()])
    await settings.load()
    expect(get).toHaveBeenCalledTimes(1)
  })

  describe('setDark', () => {
    it.each([true, false, 'auto'])('stores %j', async (mode) => {
      const settings = useSettingsStore()
      await settings.setDark(mode)
      expect(settings.dark).toBe(mode)
      expect(await getKV().get(KEYS.settings)).toEqual({ ...DEFAULTS, dark: mode })
    })

    it('stores null as auto', async () => {
      const settings = useSettingsStore()
      await settings.setDark(true)
      await settings.setDark(null)
      expect(settings.dark).toBe('auto')
      expect((await getKV().get(KEYS.settings)).dark).toBe('auto')
    })

    it.each(['dark', undefined, 1])('rejects %j', async (mode) => {
      const settings = useSettingsStore()
      expect(() => settings.setDark(mode)).toThrow(RangeError)
      expect(settings.dark).toBe('auto')
      expect(await getKV().get(KEYS.settings)).toBeUndefined()
    })

    it('survives a storage failure', async () => {
      vi.spyOn(getKV(), 'set').mockRejectedValue(new Error('quota'))
      const settings = useSettingsStore()
      await expect(settings.setDark(false)).resolves.toBeUndefined()
      expect(settings.dark).toBe(false)
    })
  })

  describe('setDefaults', () => {
    it('sets only the fields it is given', async () => {
      const settings = useSettingsStore()
      await settings.setDefaults({ tier: 'private' })
      expect(state(settings)).toEqual({ ...DEFAULTS, defaultTier: 'private' })
      await settings.setDefaults({ domain: 'finance' })
      expect(state(settings)).toEqual({ ...DEFAULTS, defaultTier: 'private', defaultDomain: 'finance' })
      expect(await getKV().get(KEYS.settings)).toEqual(state(settings))
    })

    it('normalizes the domain', async () => {
      const settings = useSettingsStore()
      await settings.setDefaults({ domain: ' Research ' })
      expect(settings.defaultDomain).toBe('research')
      await settings.setDefaults({ domain: 'general' })
      expect(settings.defaultDomain).toBe('cognicism')
    })

    it.each([
      [{ tier: 'public' }],
      [{ tier: 'global', domain: 'astrology' }],
      [{ tier: 'nope', domain: 'art' }],
      [{ domain: '' }]
    ])('rejects %j and changes nothing', async (defaults) => {
      const settings = useSettingsStore()
      expect(() => settings.setDefaults(defaults)).toThrow(RangeError)
      expect(state(settings)).toEqual(DEFAULTS)
      expect(await getKV().get(KEYS.settings)).toBeUndefined()
    })

    it('accepts no arguments', async () => {
      const settings = useSettingsStore()
      await settings.setDefaults()
      expect(await getKV().get(KEYS.settings)).toEqual(DEFAULTS)
    })
  })

  describe('setConfirmStakes', () => {
    it('asks by default, and remembers being told not to', async () => {
      const settings = useSettingsStore()
      await settings.load()
      expect(settings.confirmStakes).toBe(true)
      await settings.setConfirmStakes(false)
      expect(await getKV().get(KEYS.settings)).toEqual({ ...DEFAULTS, confirmStakes: false })
      const again = reload()
      await again.load()
      expect(again.confirmStakes).toBe(false)
    })

    it('ignores a stored value that is not a boolean', async () => {
      await getKV().set(KEYS.settings, { confirmStakes: 'no' })
      const settings = useSettingsStore()
      await settings.load()
      expect(settings.confirmStakes).toBe(true)
    })
  })

  describe('setThinkFirst', () => {
    it('does not by default, and remembers being told to', async () => {
      const settings = useSettingsStore()
      await settings.load()
      expect(settings.thinkFirst).toBe(false)
      await settings.setThinkFirst(true)
      expect(await getKV().get(KEYS.settings)).toEqual({ ...DEFAULTS, thinkFirst: true })
      const again = reload()
      await again.load()
      expect(again.thinkFirst).toBe(true)
    })
  })

  describe('setWhatsNewAfterUpdate', () => {
    it('opens by default, and remembers being told not to', async () => {
      const settings = useSettingsStore()
      await settings.load()
      expect(settings.whatsNewAfterUpdate).toBe(true)
      await settings.setWhatsNewAfterUpdate(false)
      expect(await getKV().get(KEYS.settings)).toEqual({ ...DEFAULTS, whatsNewAfterUpdate: false })
      const again = reload()
      await again.load()
      expect(again.whatsNewAfterUpdate).toBe(false)
    })
  })

  describe('setAutoUpdate', () => {
    it('is on by default, and remembers being turned off', async () => {
      const settings = useSettingsStore()
      await settings.load()
      expect(settings.autoUpdate).toBe(true)
      await settings.setAutoUpdate(false)
      expect(await getKV().get(KEYS.settings)).toEqual({ ...DEFAULTS, autoUpdate: false })
      const again = reload()
      await again.load()
      expect(again.autoUpdate).toBe(false)
    })
  })

  describe('setOpenIn', () => {
    it('stores where Open Jot opens the app, and loads it after a reload', async () => {
      const settings = useSettingsStore()
      await settings.load()
      await settings.setOpenIn('tab')
      expect(await getKV().get(KEYS.settings)).toEqual({ ...DEFAULTS, openIn: 'tab' })
      const again = reload()
      await again.load()
      expect(again.openIn).toBe('tab')
    })

    it('rejects anything but panel or tab, changing nothing', () => {
      const settings = useSettingsStore()
      expect(() => settings.setOpenIn('window')).toThrow(RangeError)
      expect(settings.openIn).toBe('panel')
    })
  })
})
