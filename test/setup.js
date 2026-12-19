import 'fake-indexeddb/auto'
import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest'
import { createPinia, getActivePinia, setActivePinia } from 'pinia'
import { useComposerStore } from 'src/stores/composer.js'
import { server } from './msw/server.js'
import { rhizome } from './msw/handlers.js'
import { uninstallWebExt } from './fakes/webext.js'
import { FakeBroadcastChannel } from './fakes/broadcast-channel.js'
import { closeSessionChannel } from 'src/services/session-sync.js'
import { forgetIrisNames } from 'src/composables/iris-name.js'

// A browser marks an animation's `finished` promise handled when cancel()
// rejects it; happy-dom does not, so a Quasar slide cut short by an unmount
// would surface as an unhandled AbortError and fail the run.
const cancelAnimation = globalThis.Animation?.prototype.cancel
if (cancelAnimation) {
  globalThis.Animation.prototype.cancel = function () {
    this.finished?.catch(() => {})
    return cancelAnimation.call(this)
  }
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))

beforeEach(() => {
  // Stake stakes at once, unless a test turns Iris review on (Rhizome's default).
  globalThis.localStorage?.setItem('fourthought-iris-review', '0')
  setActivePinia(createPinia())
  globalThis.BroadcastChannel = FakeBroadcastChannel
})

afterEach(() => {
  // A pending debounced draft save would otherwise land in the next test's storage.
  const pinia = getActivePinia()
  if (pinia?.state.value.composer) useComposerStore(pinia).cancelPersist()
  server.resetHandlers()
  rhizome.reset()
  // After the fake node's reset, so a page still mounted re-reads the seed name.
  forgetIrisNames()
  uninstallWebExt()
  closeSessionChannel()
  FakeBroadcastChannel.reset()
  setActivePinia(undefined)
})

afterAll(() => server.close())
