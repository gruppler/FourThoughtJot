import { describe, expect, it } from 'vitest'
import { notificationRoute, requestedLabel } from 'src/utils/notification.js'

const item = (fields = {}) => ({ id: 'n1', direction: 'in', target: { node_id: 'rhizome:home', thought: 'fourthought:stake:abc:7' }, ...fields })

describe('notificationRoute', () => {
  it('opens this node\'s thought with the request id', () => {
    expect(notificationRoute(item(), ['peer-1'])).toEqual({ path: '/t/fourthought%3Astake%3Aabc%3A7', query: { feedback: 'n1' } })
  })

  it('opens a peer\'s thought through that peer', () => {
    expect(notificationRoute(item({ target: { node_id: 'peer-1', thought: 's' } }), ['peer-1']).query).toEqual({ peer: 'peer-1', feedback: 'n1' })
  })

  it('leaves the request id off a sent request, and has no route without a thought', () => {
    expect(notificationRoute(item({ direction: 'out' })).query).toEqual({})
    expect(notificationRoute({ id: 'x', target: {} })).toBeNull()
  })

  it('words what was asked like Rhizome', () => {
    expect([requestedLabel({ action: 'vote' }), requestedLabel({ action: 'reply' }), requestedLabel({ action: 'either' }), requestedLabel({})])
      .toEqual(['a vote', 'a reply', 'feedback', 'feedback'])
  })

  it('opens an administrator\'s on the admin page it concerns: Network at the asking node, Node for listeners', () => {
    expect(notificationRoute({ id: 'n', event: 'connection', sender: { node_id: 'rhizome:willow' }, target: { thought: '' } }))
      .toEqual({ path: '/admin/network', query: { notification: 'n', request: 'rhizome:willow' } })
    expect(notificationRoute({ id: 'l', event: 'listeners', sender: {}, target: {} }))
      .toEqual({ path: '/admin/node', query: { notification: 'l' }, hash: '#listeners' })
  })

  it('opens a connection request from an unnamed node on the Network page', () => {
    expect(notificationRoute({ id: 'n', event: 'connection' }))
      .toEqual({ path: '/admin/network', query: { notification: 'n' } })
  })
})
