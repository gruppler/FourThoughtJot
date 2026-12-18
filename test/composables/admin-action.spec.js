import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { useAdminAction } from 'src/composables/admin-action.js'

let action
const Page = defineComponent({ setup: () => { action = useAdminAction(); return () => h('div') } })

describe('useAdminAction', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('says what an action came to, and clears success after a while', async () => {
    mount(Page)
    const pending = action.run('x', async () => 1, { done: 'Saved', failed: 'No' })
    expect(action.busy.value).toBe('x')
    expect(await pending).toBe(1)
    expect(action.busy.value).toBeNull()
    expect(action.status.value).toEqual({ text: 'Saved', error: false })
    vi.advanceTimersByTime(4000)
    expect(action.status.value).toBeNull()
  })

  it('keeps the reason an action failed', async () => {
    mount(Page)
    expect(await action.run('x', async () => { throw new Error('Nope') }, { failed: 'No' })).toBeUndefined()
    expect(action.status.value).toEqual({ text: 'Nope', error: true })
    vi.advanceTimersByTime(10000)
    expect(action.status.value).toEqual({ text: 'Nope', error: true })
    await action.run('x', async () => { throw new Error('') }, { failed: 'No' })
    expect(action.status.value).toEqual({ text: 'No', error: true })
    expect(action.busy.value).toBeNull()
  })
})
