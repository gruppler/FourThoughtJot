import { useSessionStore } from 'src/stores/session.js'

/**
 * What Health keeps on this device, for each speaker and node: only ids and
 * dates, never what anyone wrote or measured. `area` is `localStorage`, or
 * `sessionStorage` for what ends with the tab.
 */
const key = (name) => {
  const { speakerId, nodeUrl } = useSessionStore()
  return speakerId ? `jot-health-${name}:${nodeUrl}\n${speakerId}` : null
}

/** What was kept under `name`, or null. */
export function kept (name, area = 'localStorage') {
  const k = key(name)
  try {
    return k && JSON.parse(globalThis[area].getItem(k))
  } catch {
    return null
  }
}

/** Keeps `value` under `name`; null forgets it. Best effort. */
export function keep (name, value, area = 'localStorage') {
  const k = key(name)
  if (!k) return
  try {
    if (value === null) globalThis[area].removeItem(k)
    else globalThis[area].setItem(k, JSON.stringify(value))
  } catch {}
}
