import 'fake-indexeddb/auto'
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { useComposerStore } from 'src/stores/composer.js'
import { server } from './msw/server.js'
import { rhizome } from './msw/handlers.js'
import { uninstallWebExt } from './fakes/webext.js'

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))

beforeEach(() => setActivePinia(createPinia()))

afterEach(() => {
  // A pending debounced draft save would otherwise land in the next test's storage.
  const pinia = getActivePinia()
  if (pinia?.state.value.composer) useComposerStore(pinia).cancelPersist()
  server.resetHandlers()
  rhizome.reset()
  uninstallWebExt()
  setActivePinia(undefined)
})

afterAll(() => server.close())
