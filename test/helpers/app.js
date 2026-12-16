import { vi } from 'vitest'
import { getActivePinia } from 'pinia'
import { createI18n } from 'vue-i18n'
import { createMemoryHistory, createRouter } from 'vue-router'
import messages from 'src/i18n'
import { resetKV } from 'src/persistence/index.js'
import { resetRhizome } from 'src/services/rhizome/index.js'
import { resetAppUpdate } from 'src/services/app-update.js'
import { NODE, server } from '../msw/server.js'

export const createTestI18n = () => createI18n({ legacy: false, locale: 'en-US', fallbackLocale: 'en-US', messages })

export const memoryRouter = (routes) => createRouter({ history: createMemoryHistory(), routes })

/** Global plugins for `mount`: the active Pinia, i18n, and any extras (a router). */
export const plugins = (...extra) => [getActivePinia(), createTestI18n(), ...extra]

/** Puts the page at the fake node's origin, so the PWA client talks to `NODE`. */
export const atNodeOrigin = () => window.happyDOM.setURL(NODE + '/')

function deleteDatabase () {
  return new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase('jot')
    req.onsuccess = resolve
    req.onerror = () => reject(req.error)
  })
}

/**
 * Undoes env stubs, timers, mocks and msw event listeners, and drops the
 * client and KV singletons and the PWA database.
 */
export async function resetApp () {
  server.events.removeAllListeners()
  vi.unstubAllEnvs()
  vi.useRealTimers()
  vi.restoreAllMocks()
  resetRhizome()
  resetKV()
  resetAppUpdate()
  await deleteDatabase()
}
