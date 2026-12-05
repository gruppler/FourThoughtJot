import { createRelay } from './relay.js'

const api = globalThis.browser ?? globalThis.chrome
const relay = createRelay(api)

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const reply = relay.handle(message)
  if (!reply) return
  reply.then(sendResponse)
  return true
})
api.runtime.onInstalled.addListener(relay.onInstalled)
api.runtime.onStartup.addListener(relay.onStartup)
api.contextMenus.onClicked.addListener(relay.onClicked)
