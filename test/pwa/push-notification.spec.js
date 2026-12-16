import { describe, expect, it } from 'vitest'
import { notificationFor } from 'app/src-pwa/push-notification.js'

const SCOPE = 'https://jot.test/'

describe('notificationFor', () => {
  it("words each event as the app does and opens the thought's path in this app", () => {
    const shown = notificationFor({ id: 'n1', event: 'mention', sender: 'Carol', thought: 'Ask @Alice.', url: '/t/7?feedback=n1' }, SCOPE)
    expect(shown.title).toBe('Carol mentioned you')
    expect(shown.options).toMatchObject({ body: 'Ask @Alice.', tag: 'jot-n1', data: { url: 'https://jot.test/t/7?feedback=n1' } })
    expect(notificationFor({ event: 'reply', sender: '' }, SCOPE).title).toBe('Someone replied to your thought')
    expect(notificationFor({ event: 'vote', sender: 'Eve' }, SCOPE).title).toBe('Eve voted on your thought')
    expect(notificationFor({ event: 'request', sender: 'Dan' }, SCOPE).title).toBe('Dan asked for your feedback')
  })

  it('never sends a click off this app, and shortens a long thought', () => {
    expect(notificationFor({ event: 'reply', url: 'https://evil.test/x' }, SCOPE).options.data.url).toBe(SCOPE)
    expect(notificationFor({ event: 'reply', url: '//evil.test/x' }, SCOPE).options.data.url).toBe(SCOPE)
    expect(notificationFor({ event: 'reply', thought: 'x'.repeat(300) }, SCOPE).options.body).toHaveLength(140)
  })

  it('ignores what is not a notification from the node', () => {
    expect(notificationFor(null)).toBeNull()
    expect(notificationFor({ event: 'other' })).toBeNull()
    expect(notificationFor('text')).toBeNull()
  })

  it('words an administrator\'s, opening the admin page', () => {
    const asking = notificationFor({ event: 'connection', sender: 'Willow', thought: 'https://willow.test:4445', url: '/admin?notification=n&request=rhizome%3Awillow' }, SCOPE)
    expect(asking.title).toBe('Willow asks to connect')
    expect(asking.options.body).toBe('https://willow.test:4445')
    expect(asking.options.data.url).toBe(`${SCOPE}admin?notification=n&request=rhizome%3Awillow`)
    expect(notificationFor({ event: 'listeners', thought: '48 of 48 listening' }, SCOPE).title).toBe('Live feed pages were turned away')
  })
})
