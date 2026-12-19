import { describe, expect, it, vi } from 'vitest'
import { sidePanel } from 'src/services/side-panel.js'

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('sidePanel', () => {
  it('is null where the browser has no side panel', () => {
    expect(sidePanel(undefined)).toBe(null)
    expect(sidePanel({ runtime: {} })).toBe(null)
  })

  it("sets Chrome's panel page, then opens it in the popup's window", async () => {
    const api = {
      windows: { getCurrent: vi.fn(async () => ({ id: 7 })) },
      sidePanel: { setOptions: vi.fn(async () => {}), open: vi.fn(async () => {}) }
    }
    const panel = sidePanel(api)
    expect(panel.kind).toBe('chrome')
    await expect(panel.open()).rejects.toThrow()
    await panel.prepare('www/index.html#/#compose')
    await flush()
    expect(api.sidePanel.setOptions).toHaveBeenCalledWith({ path: 'www/index.html#/#compose', enabled: true })
    await panel.open()
    expect(api.sidePanel.open).toHaveBeenCalledWith({ windowId: 7 })
  })

  it("sets Firefox's sidebar page as a full URL, and opens it", async () => {
    const api = {
      runtime: { getURL: (path) => `moz-extension://id/${path}` },
      sidebarAction: { setPanel: vi.fn(async () => {}), open: vi.fn(async () => {}) }
    }
    const panel = sidePanel(api)
    expect(panel.kind).toBe('firefox')
    await panel.prepare('www/index.html#/#compose')
    expect(api.sidebarAction.setPanel).toHaveBeenCalledWith({ panel: 'moz-extension://id/www/index.html#/#compose' })
    await panel.open()
    expect(api.sidebarAction.open).toHaveBeenCalled()
  })

  it('ignores a failure to set the page', async () => {
    const api = { windows: { getCurrent: async () => ({ id: 1 }) }, sidePanel: { setOptions: vi.fn(async () => { throw new Error('no') }), open: vi.fn() } }
    await expect(sidePanel(api).prepare('x')).resolves.toBeUndefined()
  })

  it("keeps Chrome's panel closed when the popup's window is unknown", async () => {
    const api = {
      windows: { getCurrent: vi.fn(async () => { throw new Error('no window') }) },
      sidePanel: { setOptions: vi.fn(async () => {}), open: vi.fn(async () => {}) }
    }
    const panel = sidePanel(api)
    await panel.prepare('www/index.html')
    await flush()
    await expect(panel.open()).rejects.toThrow('window not known yet')

    api.windows.getCurrent = vi.fn(async () => ({}))
    await panel.prepare('www/index.html')
    await flush()
    await expect(panel.open()).rejects.toThrow('window not known yet')
    expect(api.sidePanel.open).not.toHaveBeenCalled()
  })

  it("ignores a failure to set Firefox's sidebar page", async () => {
    const api = {
      runtime: { getURL: (path) => `moz-extension://id/${path}` },
      sidebarAction: { setPanel: vi.fn(async () => { throw new Error('no') }), open: vi.fn() }
    }
    await expect(sidePanel(api).prepare('x')).resolves.toBeUndefined()
  })
})
