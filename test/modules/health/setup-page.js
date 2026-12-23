import { afterEach, beforeEach, vi } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { atNodeOrigin, resetApp } from '../../helpers/app.js'

/** What every Health page test needs: the fake node's origin, no websockets, and nothing left behind. */
export function setupPage () {
  beforeEach(() => {
    atNodeOrigin()
    vi.stubGlobal('WebSocket', undefined)
  })
  enableAutoUnmount(afterEach)
  afterEach(async () => {
    localStorage.clear()
    sessionStorage.clear()
    vi.unstubAllGlobals()
    await resetApp()
  })
}
