import { describe, expect, it } from 'vitest'
import { useFeedStore } from 'src/stores/feed.js'
import { useThreadStore } from 'src/stores/thread.js'
import { useMentionNames } from 'src/composables/mention-names.js'

describe('useMentionNames', () => {
  it('names a Discord user from the thoughts in the open thread before those in the feed', () => {
    useThreadStore().nodes = { 1: { id: 1, user_id: '951209158441570317', username: 'ada', local_username: 'Ada' } }
    useFeedStore().byId = {
      2: { id: 2, user_id: '951209158441570317', username: 'someone else' },
      3: { id: 3, user_id: 42, username: 'bob' }
    }
    const nameOf = useMentionNames()
    expect(nameOf('951209158441570317')).toBe('Ada')
    expect(nameOf('42')).toBe('bob')
    expect(nameOf('7')).toBeNull()
  })

  it('passes over thoughts by the user that carry no name', () => {
    useThreadStore().nodes = { 1: { id: 1, user_id: '42' }, 2: null }
    useFeedStore().byId = { 3: { id: 3, user_id: '42', local_username: 'Bob' } }
    expect(useMentionNames()('42')).toBe('Bob')
  })

  it('names no one while nothing is loaded', () => {
    useThreadStore().nodes = null
    useFeedStore().byId = undefined
    expect(useMentionNames()('42')).toBeNull()
  })
})
