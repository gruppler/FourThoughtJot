import { register } from 'register-service-worker'
import { offerUpdate, watchForUpdates } from 'src/services/app-update.js'

// The ready(), registered(), cached(), updatefound() and updated()
// events pass a ServiceWorkerRegistration instance in their arguments.
register(process.env.SERVICE_WORKER_FILE, {
  registered (registration) {
    watchForUpdates(registration)
  },

  // A new version is installed and waiting for this app's windows.
  updated (registration) {
    offerUpdate(registration)
  }
})
