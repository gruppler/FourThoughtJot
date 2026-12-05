import { createRelay } from './relay.js'

const api = globalThis.browser ?? globalThis.chrome
const relay = createRelay(api)

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const reply = relay.handle(message)
  if (!reply) return
  reply.then(sendResponse, (err) => sendResponse({
    ok: false,
    error: { kind: 'server', status: 0, message: err?.message ?? String(err), data: null }
  }))
  return true
})
api.runtime.onInstalled.addListener(relay.onInstalled)
api.runtime.onStartup.addListener(relay.onStartup)
api.permissions.onAdded.addListener(relay.reapplyRule)
api.permissions.onRemoved.addListener(relay.reapplyRule)
api.contextMenus.onClicked.addListener(relay.onClicked)
