import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { useComposerStore } from 'src/stores/composer.js'
import { useThreadStore } from 'src/stores/thread.js'
import { useInlineActions } from 'src/composables/inline-actions.js'

installQuasarPlugin()

let wrapper
let actions
function mountHost () {
  const Host = defineComponent({
    setup () {
      actions = useInlineActions()
      return () => h('p')
    }
  })
  wrapper = mount(Host, { global: { plugins: plugins() } })
  return actions
}

const A = { id: 1, thought: 'A', tier: 'local' }
const B = { id: '2', thought: 'B' }

beforeEach(() => atNodeOrigin())
afterEach(async () => {
  wrapper?.unmount()
  wrapper = null
  await resetApp()
})

describe('useInlineActions', () => {
  it('opens one reply at a time, targeting it, and folds it when pressed again', async () => {
    const { reply, isReplying } = mountHost()
    const composer = useComposerStore()
    await composer.load()
    reply(A)
    expect(isReplying(A)).toBe(true)
    expect(composer.draft.reply_to).toBe(1)
    reply(B)
    expect([isReplying(A), isReplying(B)]).toEqual([false, true])
    reply(B)
    expect(isReplying(B)).toBe(false)
    expect(composer.draft.reply_to).toBeNull()
  })

  it('waits while a stake runs, keeping the composer until the stake reports', async () => {
    const { reply, isReplying, closeReply } = mountHost()
    const composer = useComposerStore()
    await composer.load()
    reply(A)
    composer.staking = true
    reply(A)
    reply(B)
    expect(isReplying(A)).toBe(true)
    composer.setReplyTarget(null)
    expect(isReplying(A)).toBe(true)
    composer.staking = false
    closeReply()
    expect(isReplying(A)).toBe(false)
    reply(B)
    composer.setReplyTarget(null)
    expect(isReplying(B)).toBe(false)
  })

  it('toggles voting, remembering the thought for the vote panel, and matches ids by string', () => {
    const { vote, openVote, isVoting } = mountHost()
    vote(A)
    expect(isVoting({ id: '1' })).toBe(true)
    expect(useThreadStore().entryOf(1)).toEqual(A)
    vote(A)
    expect(isVoting(A)).toBe(false)
    openVote('2')
    expect(isVoting(B)).toBe(true)
  })

  it('drops an unstaked reply target when closed or unmounted', async () => {
    const { reply, vote, closeAll, isVoting } = mountHost()
    const composer = useComposerStore()
    await composer.load()
    reply(A)
    vote(A)
    closeAll()
    expect(isVoting(A)).toBe(false)
    expect(composer.draft.reply_to).toBeNull()
    reply(A)
    wrapper.unmount()
    wrapper = null
    expect(composer.draft.reply_to).toBeNull()
  })

  it('shows Reply and Vote one at a time: opening either folds the other', async () => {
    const { reply, vote, openVote, isReplying, isVoting } = mountHost()
    const composer = useComposerStore()
    await composer.load()
    reply(A)
    vote(B)
    expect(isVoting(B)).toBe(true)
    expect(isReplying(A)).toBe(false)
    expect(composer.draft.reply_to).toBeNull()
    reply(A)
    expect(isReplying(A)).toBe(true)
    expect(isVoting(B)).toBe(false)
    openVote(A.id)
    expect(isVoting(A)).toBe(true)
    expect(isReplying(A)).toBe(false)
  })

  it('leaves a reply whose stake is running, opening no vote beside it', async () => {
    const { reply, vote, isReplying, isVoting } = mountHost()
    const composer = useComposerStore()
    await composer.load()
    reply(A)
    composer.staking = true
    vote(B)
    expect(isReplying(A)).toBe(true)
    expect(isVoting(B)).toBe(false)
  })

  it('opens no vote by id beside a reply whose stake is running', async () => {
    const { reply, openVote, isReplying, isVoting } = mountHost()
    const composer = useComposerStore()
    await composer.load()
    reply(A)
    composer.staking = true
    openVote(B.id)
    expect(isReplying(A)).toBe(true)
    expect(isVoting(B)).toBe(false)
  })
})
