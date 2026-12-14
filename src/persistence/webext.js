const api = () => globalThis.browser ?? globalThis.chrome
const area = () => api().storage.local

/**
 * Key-value adapter over the WebExtension `storage.local` area, looked up on each call.
 *
 * `watch(key, fn)` calls `fn(value)` whenever any of the extension's pages
 * (this one included) changes `key`, with undefined once it is removed, and
 * returns a function that stops it.
 *
 * @returns {{ get(key: string): Promise<any>, set(key: string, value: any): Promise<void>, remove(key: string): Promise<void>, watch(key: string, fn: (value: any) => void): () => void }}
 */
export function webextKV () {
  return {
    get: async (key) => (await area().get(key))[key],
    set: async (key, value) => { await area().set({ [key]: value }) },
    remove: async (key) => { await area().remove(key) },
    watch: (key, fn) => {
      const events = api().storage.onChanged
      const listener = (changes, areaName) => {
        if (areaName === 'local' && key in changes) fn(changes[key].newValue)
      }
      events.addListener(listener)
      return () => events.removeListener(listener)
    }
  }
}
