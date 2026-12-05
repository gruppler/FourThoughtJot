import { describe, expect, it } from 'vitest'
import { installWebExt } from '../fakes/webext.js'
import {
  applyOriginRule,
  buildOriginRule,
  hasNodePermission,
  requestNodePermission
} from 'app/src-bex/origin-rule.js'

const NODE = 'https://node.example.com'

const rule = (extra = {}) => ({
  id: 1,
  priority: 1,
  action: {
    type: 'modifyHeaders',
    requestHeaders: [{ header: 'origin', operation: 'set', value: NODE }]
  },
  condition: {
    requestDomains: ['node.example.com'],
    resourceTypes: ['xmlhttprequest', 'other'],
    ...extra
  }
})

describe('buildOriginRule', () => {
  it('scopes the rule to the extension when given its id', () => {
    expect(buildOriginRule(NODE, { extensionId: 'abc' })).toEqual(rule({ initiatorDomains: ['abc'] }))
  })

  it('has no initiatorDomains key without an extension id', () => {
    const built = buildOriginRule(NODE)
    expect(built).toEqual(rule())
    expect('initiatorDomains' in built.condition).toBe(false)
    expect('initiatorDomains' in buildOriginRule(NODE, { extensionId: '' }).condition).toBe(false)
  })

  it('matches on hostname only, ignoring the port', () => {
    const built = buildOriginRule('http://127.0.0.1:8765')
    expect(built.condition.requestDomains).toEqual(['127.0.0.1'])
    expect(built.action.requestHeaders[0].value).toBe('http://127.0.0.1:8765')
  })
})

describe('applyOriginRule', () => {
  it('replaces every existing dynamic rule with the node rule', async () => {
    const fake = installWebExt()
    fake.state.dynamicRules = [{ id: 3 }, { id: 7 }]
    await applyOriginRule(fake, NODE)
    expect(fake.declarativeNetRequest.updateDynamicRules).toHaveBeenCalledWith({
      removeRuleIds: [3, 7],
      addRules: [rule()]
    })
    expect(fake.state.dynamicRules).toEqual([rule()])
  })

  it('passes options through to the rule', async () => {
    const fake = installWebExt()
    await applyOriginRule(fake, NODE, { extensionId: 'abc' })
    expect(fake.state.dynamicRules).toEqual([rule({ initiatorDomains: ['abc'] })])
  })

  it('removes every rule and adds none for a null origin', async () => {
    const fake = installWebExt()
    fake.state.dynamicRules = [{ id: 3 }, { id: 7 }]
    await applyOriginRule(fake, null)
    expect(fake.declarativeNetRequest.updateDynamicRules).toHaveBeenCalledWith({
      removeRuleIds: [3, 7],
      addRules: []
    })
    expect(fake.state.dynamicRules).toEqual([])
  })

  it('can be re-applied without a duplicate id', async () => {
    const fake = installWebExt()
    await applyOriginRule(fake, NODE)
    await applyOriginRule(fake, 'https://other.example')
    expect(fake.state.dynamicRules).toHaveLength(1)
    expect(fake.state.dynamicRules[0].condition.requestDomains).toEqual(['other.example'])
  })
})

describe('node permission', () => {
  it('checks the <origin>/* host pattern', async () => {
    const fake = installWebExt()
    await expect(hasNodePermission(fake, NODE)).resolves.toBe(false)
    fake.state.permissions.origins.push(NODE + '/*')
    await expect(hasNodePermission(fake, NODE)).resolves.toBe(true)
    expect(fake.permissions.contains).toHaveBeenCalledWith({ origins: [NODE + '/*'] })
  })

  it('requests the <origin>/* host pattern', async () => {
    const fake = installWebExt()
    await expect(requestNodePermission(fake, NODE)).resolves.toBe(true)
    expect(fake.permissions.request).toHaveBeenCalledWith({ origins: [NODE + '/*'] })
    expect(fake.state.permissions.origins).toEqual([NODE + '/*'])
  })

  it('resolves false when the request is denied', async () => {
    const fake = installWebExt()
    fake.state.grantOnRequest = false
    await expect(requestNodePermission(fake, NODE)).resolves.toBe(false)
  })

  it('resolves false when the browser refuses the request', async () => {
    const fake = installWebExt()
    fake.permissions.request.mockRejectedValueOnce(new Error('permissions.request may only be called from a user input handler'))
    await expect(requestNodePermission(fake, NODE)).resolves.toBe(false)
  })
})
