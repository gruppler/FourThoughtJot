import { describe, expect, it } from 'vitest'
import { installWebExt } from '../fakes/webext.js'
import * as originRule from 'app/src-bex/origin-rule.js'

const { applyOriginRule, buildOriginRule, hasNodePermission } = originRule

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
    urlFilter: '|https://node.example.com/',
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

  it('anchors an origin without a port on that origin', () => {
    expect(buildOriginRule(NODE).condition.urlFilter).toBe('|https://node.example.com/')
  })

  it('anchors an origin with a port on that origin and port', () => {
    const built = buildOriginRule('http://127.0.0.1:8765')
    expect(built.condition.requestDomains).toEqual(['127.0.0.1'])
    expect(built.condition.urlFilter).toBe('|http://127.0.0.1:8765/')
    expect(built.action.requestHeaders[0].value).toBe('http://127.0.0.1:8765')
  })
})

describe('applyOriginRule', () => {
  it('replaces every existing dynamic rule with the node rule', async () => {
    const fake = installWebExt()
    fake.state.dynamicRules = [{ id: 3 }, { id: 7 }]
    await applyOriginRule(fake, NODE)
    expect(fake.declarativeNetRequest.updateDynamicRules).toHaveBeenCalledWith({
      removeRuleIds: [1, 3, 7],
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
      removeRuleIds: [1, 3, 7],
      addRules: []
    })
    expect(fake.state.dynamicRules).toEqual([])
  })

  it('always removes rule id 1, once, even with no existing rules', async () => {
    const fake = installWebExt()
    await applyOriginRule(fake, NODE)
    expect(fake.declarativeNetRequest.updateDynamicRules).toHaveBeenLastCalledWith({
      removeRuleIds: [1],
      addRules: [rule()]
    })
    fake.state.dynamicRules = [{ id: 1 }, { id: 4 }]
    await applyOriginRule(fake, null)
    expect(fake.declarativeNetRequest.updateDynamicRules).toHaveBeenLastCalledWith({
      removeRuleIds: [1, 4],
      addRules: []
    })
  })

  it('adds the rule even when a stale read misses the existing one', async () => {
    const fake = installWebExt()
    fake.state.dynamicRules = [rule()]
    fake.declarativeNetRequest.getDynamicRules.mockResolvedValueOnce([])
    await applyOriginRule(fake, NODE)
    expect(fake.state.dynamicRules).toEqual([rule()])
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
  it('offers no way to request permission from the background', () => {
    expect(originRule).not.toHaveProperty('requestNodePermission')
  })

  it('in Chromium checks <origin>/* for an origin without a port', async () => {
    const fake = installWebExt()
    await expect(hasNodePermission(fake, NODE)).resolves.toBe(false)
    fake.state.permissions.origins.push(NODE + '/*')
    await expect(hasNodePermission(fake, NODE)).resolves.toBe(true)
    expect(fake.permissions.contains).toHaveBeenCalledWith({ origins: [NODE + '/*'] })
  })

  it('in Chromium checks <origin>/* with the port kept', async () => {
    const fake = installWebExt()
    fake.state.permissions.origins.push('https://node.example.com/*')
    await expect(hasNodePermission(fake, 'https://node.example.com:8443')).resolves.toBe(false)
    expect(fake.permissions.contains).toHaveBeenCalledWith({ origins: ['https://node.example.com:8443/*'] })
  })

  it('in Firefox checks <scheme>://<hostname>/* with the port dropped', async () => {
    const fake = installWebExt()
    fake.runtime.getURL.mockImplementation((path = '') => `moz-extension://fake-uuid/${path}`)
    fake.state.permissions.origins.push('https://node.example.com/*')
    await expect(hasNodePermission(fake, 'https://node.example.com:8443')).resolves.toBe(true)
    expect(fake.permissions.contains).toHaveBeenCalledWith({ origins: ['https://node.example.com/*'] })
  })
})
