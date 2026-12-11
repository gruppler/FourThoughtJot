import { describe, expect, it } from 'vitest'
import { installWebExt } from '../fakes/webext.js'
import { requestNodePermission } from 'src/services/rhizome/node-permission.js'

const NODE = 'https://node.example.com'

describe('requestNodePermission', () => {
  it('requests the <origin>/* host pattern and resolves the grant', async () => {
    const fake = installWebExt()
    await expect(requestNodePermission(fake, NODE)).resolves.toBe(true)
    expect(fake.permissions.request).toHaveBeenCalledWith({ origins: [NODE + '/*'] })
    expect(fake.state.permissions.origins).toEqual([NODE + '/*'])
  })

  it('requests the host without its port', async () => {
    const fake = installWebExt()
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
