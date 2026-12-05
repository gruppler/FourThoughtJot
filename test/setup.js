import 'fake-indexeddb/auto'
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { server } from './msw/server.js'
import { rhizome } from './msw/handlers.js'
import { uninstallWebExt } from './fakes/webext.js'

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))

beforeEach(() => setActivePinia(createPinia()))

afterEach(() => {
  server.resetHandlers()
  rhizome.reset()
  uninstallWebExt()
  setActivePinia(undefined)
})

afterAll(() => server.close())
