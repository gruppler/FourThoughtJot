const area = () => (globalThis.browser ?? globalThis.chrome).storage.local

/**
 * Key-value adapter over the WebExtension `storage.local` area, looked up on each call.
 *
 * @returns {{ get(key: string): Promise<any>, set(key: string, value: any): Promise<void>, remove(key: string): Promise<void> }}
 */
export function webextKV () {
  return {
    get: async (key) => (await area().get(key))[key],
    set: async (key, value) => { await area().set({ [key]: value }) },
    remove: async (key) => { await area().remove(key) }
  }
}
