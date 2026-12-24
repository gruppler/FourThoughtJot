import { defineStore } from 'pinia'
import { ref } from 'vue'
import { KEYS, getKV } from 'src/persistence/index.js'
import { ALLOWED_DOMAINS, ALLOWED_TIERS, normalizeDomain } from 'src/constants/fourthought.js'

const DARK_MODES = ['auto', true, false]
const OPEN_IN = ['panel', 'tab']
const NAVS = ['auto', 'full', 'mini']
const BOOLEANS = [true, false]

/**
 * User preferences, persisted under `KEYS.settings`: the theme (`dark`:
 * `'auto'`, `true` or `false`) and the tier and domain new thoughts start
 * with, and where the extension's Open Jot opens the app (`openIn`: the
 * browser's side panel, `'panel'`, or a new `'tab'`), and whether staking a
 * thought or casting a vote directly asks first (`confirmStakes`), and
 * whether Iris thinks before answering where the node can (`thinkFirst`), and
 * whether What's new opens after an update (`whatsNewAfterUpdate`), and
 * whether the app takes a new version by itself (`autoUpdate`), and whether
 * the navigation beside the page has names (`nav`: `'full'`, `'mini'`, or
 * `'auto'`, by the window's width). Stored
 * fields that are not valid values are ignored on `load()`.
 */
export const useSettingsStore = defineStore('settings', () => {
  const dark = ref('auto')
  const defaultTier = ref('local')
  const defaultDomain = ref('cognicism')
  const openIn = ref('panel')
  const confirmStakes = ref(true)
  const thinkFirst = ref(false)
  const whatsNewAfterUpdate = ref(true)
  const autoUpdate = ref(true)
  const nav = ref('auto')

  let loading = null
  // Fields set since the running `load()` started. Their values are newer than
  // the stored ones, so `read()` leaves them alone.
  const dirty = new Set()

  /** Writes the current settings. Best-effort: a storage failure is ignored. */
  function persist () {
    const value = { dark: dark.value, defaultTier: defaultTier.value, defaultDomain: defaultDomain.value, openIn: openIn.value, confirmStakes: confirmStakes.value, thinkFirst: thinkFirst.value, whatsNewAfterUpdate: whatsNewAfterUpdate.value, autoUpdate: autoUpdate.value, nav: nav.value }
    return getKV().set(KEYS.settings, value).then(() => {}, () => {})
  }

  /** Resolves false when storage could not be read. */
  async function read () {
    dirty.clear()
    let saved
    try {
      saved = await getKV().get(KEYS.settings)
    } catch {
      return false
    }
    if (!saved || typeof saved !== 'object') return true
    const fields = [
      [dark, 'dark', DARK_MODES],
      [defaultTier, 'defaultTier', ALLOWED_TIERS],
      [defaultDomain, 'defaultDomain', ALLOWED_DOMAINS],
      [openIn, 'openIn', OPEN_IN],
      [confirmStakes, 'confirmStakes', BOOLEANS],
      [thinkFirst, 'thinkFirst', BOOLEANS],
      [whatsNewAfterUpdate, 'whatsNewAfterUpdate', BOOLEANS],
      [autoUpdate, 'autoUpdate', BOOLEANS],
      [nav, 'nav', NAVS]
    ]
    let applied = false
    for (const [field, key, allowed] of fields) {
      if (!dirty.has(key) && allowed.includes(saved[key])) {
        field.value = saved[key]
        applied = true
      }
    }
    // A change made during the read persisted defaults for the other fields.
    if (applied && dirty.size) await persist()
    return true
  }

  /**
   * Reads the stored settings once. Concurrent and later calls share the first
   * call's promise; a call that could not read storage keeps the current
   * values, is not kept, and never rejects. Fields changed while the read is
   * out keep their new values.
   */
  function load () {
    if (!loading) {
      loading = read().then((ok) => {
        if (!ok) loading = null
      })
    }
    return loading
  }

  /** Sets the theme; `null` means `'auto'`. Throws `RangeError` for any other value. */
  function setDark (mode) {
    const value = mode === null ? 'auto' : mode
    if (!DARK_MODES.includes(value)) throw new RangeError(`dark must be one of auto, true, false`)
    dark.value = value
    dirty.add('dark')
    return persist()
  }

  /**
   * Sets the default tier and/or domain. Throws `RangeError`, changing
   * nothing, when either given value is not allowed. The domain is
   * normalized first (trimmed, lowercased, `general` → `cognicism`).
   */
  function setDefaults ({ tier, domain } = {}) {
    if (tier !== undefined && !ALLOWED_TIERS.includes(tier)) {
      throw new RangeError(`tier must be one of ${ALLOWED_TIERS.join(', ')}`)
    }
    const normalized = domain === undefined ? undefined : normalizeDomain(domain, null)
    if (normalized === null) {
      throw new RangeError(`domain must be one of ${ALLOWED_DOMAINS.join(', ')}`)
    }
    if (tier !== undefined) {
      defaultTier.value = tier
      dirty.add('defaultTier')
    }
    if (normalized !== undefined) {
      defaultDomain.value = normalized
      dirty.add('defaultDomain')
    }
    return persist()
  }

  /** Sets where Open Jot opens the app. Throws `RangeError` for anything but `'panel'` or `'tab'`. */
  function setOpenIn (value) {
    if (!OPEN_IN.includes(value)) throw new RangeError('openIn must be panel or tab')
    openIn.value = value
    dirty.add('openIn')
    return persist()
  }

  /** Sets whether direct stakes and votes ask first. */
  function setConfirmStakes (value) {
    confirmStakes.value = Boolean(value)
    dirty.add('confirmStakes')
    return persist()
  }

  /** Sets whether Iris thinks before answering, where the node can. */
  function setThinkFirst (value) {
    thinkFirst.value = Boolean(value)
    dirty.add('thinkFirst')
    return persist()
  }

  /** Sets whether What's new opens after an update. */
  function setWhatsNewAfterUpdate (value) {
    whatsNewAfterUpdate.value = Boolean(value)
    dirty.add('whatsNewAfterUpdate')
    return persist()
  }

  /** Sets whether the app takes a new version by itself. */
  function setAutoUpdate (value) {
    autoUpdate.value = Boolean(value)
    dirty.add('autoUpdate')
    return persist()
  }

  /** Sets whether the side navigation has names. Throws `RangeError` for anything but `'auto'`, `'full'`, or `'mini'`. */
  function setNav (value) {
    if (!NAVS.includes(value)) throw new RangeError('nav must be auto, full, or mini')
    nav.value = value
    dirty.add('nav')
    return persist()
  }

  return { dark, defaultTier, defaultDomain, openIn, confirmStakes, thinkFirst, whatsNewAfterUpdate, autoUpdate, nav, load, setDark, setDefaults, setOpenIn, setConfirmStakes, setThinkFirst, setWhatsNewAfterUpdate, setAutoUpdate, setNav }
})
