import { createBridge } from '#q-app/bex/background'

const bridge = createBridge({ debug: false })

chrome.runtime.onInstalled.addListener(() => {
  try {
    chrome.contextMenus.create({
      id: 'FourThoughtJotText',
      title: 'Jot this thought',
      contexts: ['selection']
    })
  } catch (e) {
    // context menu may already exist on reload
  }
})

chrome.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId !== 'FourThoughtJotText') return
  const thought = (info.selectionText || '').trim()
  if (!thought) return

  try {
    await chrome.storage.local.set({ 'jot-selection': thought })
  } catch {}

  // Open the popup — context menu click counts as user gesture
  try {
    await chrome.action.openPopup()
  } catch {}
})

bridge.on('log', ({ from, payload }) => {
  console.log(`[BEX] @log from "${from}"`, payload)
})

bridge.on('storage.get', ({ payload }) => {
  return new Promise(resolve => {
    if (payload === void 0) {
      chrome.storage.local.get(null, items => resolve(Object.values(items)))
    } else {
      chrome.storage.local.get([payload], items => resolve(items[payload]))
    }
  })
})

bridge.on('storage.set', async ({ payload }) => {
  await chrome.storage.local.set({ [payload.key]: payload.value })
})

bridge.on('storage.remove', async ({ payload }) => {
  await chrome.storage.local.remove(payload)
})
