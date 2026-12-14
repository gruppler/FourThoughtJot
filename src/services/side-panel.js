/**
 * The browser's side panel for the extension's own app: Chrome's `sidePanel`
 * (114+, also Edge) or Firefox's `sidebarAction`. Null where there is none.
 *
 * `prepare(path)` sets the page the panel shows, ahead of a click: both
 * browsers open a panel only from a user gesture, synchronously, so `open()`
 * must not wait on anything first. `open()` opens it in the window
 * `prepare()` found, and resolves once it is open.
 *
 * @param {object} api the WebExtension API (`browser` or `chrome`)
 */
export function sidePanel (api) {
  if (api?.sidePanel?.open) {
    let windowId = null
    return {
      kind: 'chrome',
      prepare (path) {
        api.windows?.getCurrent?.().then((win) => { windowId = win?.id ?? null }, () => {})
        return Promise.resolve(api.sidePanel.setOptions({ path, enabled: true })).catch(() => {})
      },
      // Chrome needs the window; until `prepare()` has it, this rejects and the caller opens a tab.
      open: () => (windowId === null ? Promise.reject(new Error('window not known yet')) : api.sidePanel.open({ windowId }))
    }
  }
  if (api?.sidebarAction?.open) {
    return {
      kind: 'firefox',
      prepare: (path) => Promise.resolve(api.sidebarAction.setPanel({ panel: api.runtime.getURL(path) })).catch(() => {}),
      open: () => api.sidebarAction.open()
    }
  }
  return null
}
