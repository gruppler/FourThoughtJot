import { defineStore } from 'pinia'
import { ref } from 'vue'
import { KEYS, getKV } from 'src/persistence/index.js'
import { ALLOWED_DOMAINS, ALLOWED_TIERS, normalizeDomain } from 'src/constants/fourthought.js'

const DARK_MODES = ['auto', true, false]

/**
 * User preferences, persisted under `KEYS.settings`: the theme (`dark`:
 * `'auto'`, `true` or `false`) and the tier and domain new thoughts start
 * with. Stored fields that are not valid values are ignored on `load()`.
 */
export const useSettingsStore = defineStore('settings', () => {
  const dark = ref('auto')
  const defaultTier = ref('local')
  const defaultDomain = ref('cognicism')

  let loading = null
  // Bumped by every change; a `load()` that reads storage across a change
  // drops what it read, since the change is newer and already persisted.
  let epoch = 0

  /** Writes the current settings. Best-effort: a storage failure is ignored. */
  function persist () {
    epoch++
    const value = { dark: dark.value, defaultTier: defaultTier.value, defaultDomain: defaultDomain.value }
    return getKV().set(KEYS.settings, value).then(() => {}, () => {})
  }

  async function read () {
    const started = epoch
    let saved
    try {
      saved = await getKV().get(KEYS.settings)
    } catch {
      loading = null
      return
    }
    if (epoch !== started || !saved || typeof saved !== 'object') return
    if (DARK_MODES.includes(saved.dark)) dark.value = saved.dark
    if (ALLOWED_TIERS.includes(saved.defaultTier)) defaultTier.value = saved.defaultTier
    if (ALLOWED_DOMAINS.includes(saved.defaultDomain)) defaultDomain.value = saved.defaultDomain
  }

  /**
   * Reads the stored settings once. Concurrent and later calls share the first
   * call's promise; a call that could not read storage keeps the current
   * values, is not kept, and never rejects.
   */
  function load () {
    if (!loading) loading = read()
    return loading
  }

  /** Sets the theme; `null` means `'auto'`. Throws `RangeError` for any other value. */
  function setDark (mode) {
    const value = mode === null ? 'auto' : mode
    if (!DARK_MODES.includes(value)) throw new RangeError(`dark must be one of auto, true, false`)
    dark.value = value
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
    if (tier !== undefined) defaultTier.value = tier
    if (normalized !== undefined) defaultDomain.value = normalized
    return persist()
  }

  return { dark, defaultTier, defaultDomain, load, setDark, setDefaults }
})
