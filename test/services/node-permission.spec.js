import { describe, expect, it } from 'vitest'
import { installWebExt } from '../fakes/webext.js'
import { isFirefox, nodeHostPattern, requestNodePermission } from 'src/services/rhizome/node-permission.js'

const NODE = 'https://node.example.com'

const firefox = (fake) => {
  fake.runtime.getURL.mockImplementation((path = '') => `moz-extension://fake-uuid/${path}`)
  return fake
}

describe('isFirefox', () => {
  it('is true for a moz-extension: URL and false for chrome-extension:', () => {
    expect(isFirefox(installWebExt())).toBe(false)
    expect(isFirefox(firefox(installWebExt()))).toBe(true)
  })
})

describe('nodeHostPattern', () => {
  it('in Chromium is <origin>/*, keeping any port', () => {
    const fake = installWebExt()
    expect(nodeHostPattern(NODE, fake)).toBe('https://node.example.com/*')
    expect(nodeHostPattern('http://127.0.0.1:8765', fake)).toBe('http://127.0.0.1:8765/*')
  })

  it('in Firefox is <scheme>://<hostname>/*, dropping any port', () => {
    const fake = firefox(installWebExt())
    expect(nodeHostPattern(NODE, fake)).toBe('https://node.example.com/*')
    expect(nodeHostPattern('http://127.0.0.1:8765', fake)).toBe('http://127.0.0.1/*')
  })
})

describe('requestNodePermission', () => {
  it('in Chromium requests <origin>/* and resolves the grant', async () => {
    const fake = installWebExt()
    await expect(requestNodePermission(fake, NODE)).resolves.toBe(true)
    expect(fake.permissions.request).toHaveBeenCalledWith({ origins: [NODE + '/*'] })
    expect(fake.state.permissions.origins).toEqual([NODE + '/*'])
  })

  it('in Chromium requests <origin>/* with the port kept', async () => {
    const fake = installWebExt()
    await requestNodePermission(fake, 'http://127.0.0.1:8765')
    expect(fake.permissions.request).toHaveBeenCalledWith({ origins: ['http://127.0.0.1:8765/*'] })
  })

  it('in Firefox requests <scheme>://<hostname>/* with the port dropped', async () => {
    const fake = firefox(installWebExt())
    await requestNodePermission(fake, 'http://127.0.0.1:8765')
    expect(fake.permissions.request).toHaveBeenCalledWith({ origins: ['http://127.0.0.1/*'] })
  })

  it('calls permissions.request synchronously', () => {
    const fake = installWebExt()
    requestNodePermission(fake, NODE)
    expect(fake.permissions.request).toHaveBeenCalledTimes(1)
  })

  it('resolves false when the user declines', async () => {
    const fake = installWebExt()
    fake.state.grantOnRequest = false
    await expect(requestNodePermission(fake, NODE)).resolves.toBe(false)
  })

  it('lets a rejection propagate', async () => {
    const fake = installWebExt()
    const err = new Error('permissions.request may only be called from a user input handler')
    fake.permissions.request.mockRejectedValueOnce(err)
    await expect(requestNodePermission(fake, NODE)).rejects.toBe(err)
  })
})
