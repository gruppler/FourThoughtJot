import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, DOMWrapper, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QBtn, QMenu, QTooltip, Screen } from 'quasar'
import { HttpResponse } from 'msw'
import { server } from '../msw/server.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import ChatPage, { threadPrompt } from 'src/pages/ChatPage.vue'
import ChatConversation from 'src/components/ChatConversation.vue'
import { useChatStore } from 'src/stores/chat.js'
import { LEAVE_MS, PRESS_MS } from 'src/composables/thought-peek.js'
import { iconPath } from '../helpers/icon.js'
import { SETTLE_MS } from 'src/utils/height-transition.js'
import { storePlace } from 'src/utils/places.js'
import UndoToast from 'src/components/UndoToast.vue'
import ICONS from 'src/icons.js'
import { fakeSpeech } from '../fakes/speech.js'

installQuasarPlugin()

// DOMPurify does not work under happy-dom; safe-markdown has its own spec in
// jsdom. Here it is a stand-in that knows bold and FourThought links.
vi.mock('src/utils/safe-markdown.js', async (importOriginal) => ({
  thoughtRoute: (await importOriginal()).thoughtRoute,
  safeMarkdown: (text) => text
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[(.+?)\]\(\/fourthought\?thought=(\w+)\)/g, '<a href="/fourthought?thought=$2" data-route="/t/$2">$1</a>')
}))

beforeEach(() => {
  atNodeOrigin()
  vi.stubGlobal('WebSocket', undefined)
})
// Each page goes with its test, and with it the menu it teleported.
enableAutoUnmount(afterEach)
afterEach(async () => {
  vi.unstubAllGlobals()
  await resetApp()
})

async function mountChat (login = 'alice') {
  rhizome.signIn(login)
  await useSessionStore().init()
  const router = memoryRouter([
    { path: '/chat', component: ChatPage },
    { path: '/t/:id', component: { render: () => h('div', 'thread') } }
  ])
  await router.push('/chat')
  const wrapper = mount({ render: () => h(RouterView) }, { attachTo: document.body, global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const findAll = (wrapper, name) => wrapper.findAll(`[data-test="${name}"]`)

/** The text of the tooltip of `el`, once shown. */
async function tooltip (el) {
  const tip = el.findComponent(QTooltip)
  tip.vm.show()
  await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')).not.toBeNull())
  const text = [...document.body.querySelectorAll('.q-tooltip')].at(-1).textContent.trim()
  tip.vm.hide()
  await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')).toBeNull())
  return text
}

describe('ChatPage', () => {
  it('explains when chat is not enabled for the account', async () => {
    const { wrapper } = await mountChat('reader')
    expect(find(wrapper, 'not-allowed').text()).toBe('Iris is not enabled for this account')
    expect(find(wrapper, 'composer').exists()).toBe(false)
  })

  describe('retry, edit and delete', () => {
    const said = (text) => [{ role: 'user', content: text }, { role: 'assistant', content: `You said: ${text}` }]
    const actionsOf = (wrapper, i) => wrapper.findAll('[data-message-index]')[i]

    it('offers answering again on answers, editing on my messages, and deleting on both', async () => {
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: [...said('One'), { role: 'user', content: 'Integrate [this thread](/fourthought?thought=1).' }] }
      const { wrapper } = await mountChat()
      const has = (i, what) => actionsOf(wrapper, i).find(`[data-test="message-${what}"]`).exists()
      expect([has(0, 'edit-start'), has(0, 'regenerate'), has(0, 'delete')]).toEqual([true, false, true])
      expect([has(1, 'edit-start'), has(1, 'regenerate'), has(1, 'delete')]).toEqual([false, true, true])
      // A thread integration is asked again, not edited.
      expect([has(2, 'edit-start'), has(2, 'delete')]).toEqual([false, true])
    })

    it('answers again in place of the answer', async () => {
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: [...said('One'), ...said('Two')] }
      rhizome.state.chatAnswer = (prompt) => `Again: ${prompt}`
      const { wrapper } = await mountChat()
      await actionsOf(wrapper, 1).find('[data-test="message-regenerate"]').trigger('click')
      await vi.waitFor(() => expect(document.querySelector('[data-test="regenerate-again"]')).not.toBeNull())
      document.querySelector('[data-test="regenerate-again"]').click()
      await vi.waitFor(() => expect(rhizome.state.chats['spk-alice'].messages).toEqual([{ role: 'user', content: 'One' }, { role: 'assistant', content: 'Again: One' }]))
      await flushPromises()
      expect(wrapper.findAll('[data-message-index]')).toHaveLength(2)
    })

    it('edits my message in place and sends it, or keeps it on cancel', async () => {
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: [...said('One'), ...said('Two')] }
      const { wrapper } = await mountChat()
      await actionsOf(wrapper, 0).find('[data-test="message-edit-start"]').trigger('click')
      expect(wrapper.find('[data-test="message-edit"] textarea').element.value).toBe('One')
      await find(wrapper, 'message-edit-cancel').trigger('click')
      expect(find(wrapper, 'message-edit').exists()).toBe(false)
      expect(rhizome.state.chats['spk-alice'].messages).toHaveLength(4)
      await actionsOf(wrapper, 2).find('[data-test="message-edit-start"]').trigger('click')
      await wrapper.find('[data-test="message-edit"] textarea').setValue('Three')
      await find(wrapper, 'message-edit-send').trigger('click')
      await vi.waitFor(() => expect(rhizome.state.chats['spk-alice'].messages).toEqual([...said('One'), ...said('Three')]))
    })

    it('on a phone, folds the message box away while a message is edited, keeping its draft', async () => {
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: [...said('One'), ...said('Two')] }
      const { wrapper } = await mountChat()
      const screen = wrapper.findComponent(ChatPage).vm.$q.screen
      const composer = () => find(wrapper, 'composer')
      await composer().find('textarea').setValue('Half written')
      // Wide: the box stays.
      await actionsOf(wrapper, 0).find('[data-test="message-edit-start"]').trigger('click')
      expect(composer().isVisible()).toBe(true)
      await find(wrapper, 'message-edit-cancel').trigger('click')
      screen.lt.sm = true
      try {
        await actionsOf(wrapper, 0).find('[data-test="message-edit-start"]').trigger('click')
        await vi.waitFor(() => expect(composer().isVisible()).toBe(false))
        await find(wrapper, 'message-edit-cancel').trigger('click')
        await vi.waitFor(() => expect(composer().isVisible()).toBe(true))
        expect(composer().find('textarea').element.value).toBe('Half written')
      } finally {
        screen.lt.sm = false
      }
    })

    it('shows the thoughts an edited message refers to, and sends it with those removed or added', async () => {
      const flood = rhizome.state.entries.find((e) => e.thought === 'Will it flood the town?')
      const asked = `One\n\nThoughts I'm referring to:\n- [#7](/fourthought?thought=7) (question): "Why?"`
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'user', content: asked }, { role: 'assistant', content: 'Because.' }] }
      const { wrapper } = await mountChat()
      await actionsOf(wrapper, 0).find('[data-test="message-edit-start"]').trigger('click')
      const edit = () => wrapper.find('[data-test="message-edit"]')
      expect(edit().findAll('[data-test="chat-reference"]')).toHaveLength(1)
      await edit().find('[data-test="chat-reference-remove"]').trigger('click')
      expect(edit().findAll('[data-test="chat-reference"]')).toHaveLength(0)
      await find(wrapper, 'message-edit-attach').trigger('click')
      await flushPromises()
      vi.useFakeTimers({ shouldAdvanceTime: true })
      await edit().find('[data-test="chat-reference-search"]').setValue('flood')
      await vi.advanceTimersByTimeAsync(300)
      vi.useRealTimers()
      await vi.waitFor(() => expect(edit().findAll('[data-test="chat-reference-option"]').length).toBeGreaterThan(0))
      await edit().find('[data-test="chat-reference-option"]').trigger('click')
      await flushPromises()
      expect(edit().findAll('[data-test="chat-reference"]')).toHaveLength(1)
      // The composer's own attachments are untouched.
      expect(useChatStore().attached).toEqual([])
      await find(wrapper, 'message-edit-send').trigger('click')
      await vi.waitFor(() => expect(rhizome.state.chats['spk-alice'].messages[0].content).toBe(
        `One\n\nThoughts I'm referring to:\n- [#${flood.id}](/fourthought?thought=${flood.id}) (question): "Will it flood the town?"`))
    })

    it('keeps a whole thread whole in a message edited', async () => {
      rhizome.state.features = ['thread_references']
      const asked = `One\n\nThoughts I'm referring to:\n- The whole thread of [#7](/fourthought?thought=7) (question): "Why?"`
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'user', content: asked }, { role: 'assistant', content: 'Because.' }] }
      const { wrapper } = await mountChat()
      expect(find(wrapper, 'message-reference').text()).toContain('Whole thread')
      await actionsOf(wrapper, 0).find('[data-test="message-edit-start"]').trigger('click')
      await wrapper.find('[data-test="message-edit"] textarea').setValue('Two')
      await find(wrapper, 'message-edit-send').trigger('click')
      await vi.waitFor(() => expect(rhizome.state.chats['spk-alice'].messages[0].content).toBe(asked.replace('One', 'Two')))
      await vi.waitFor(() => expect(rhizome.state.runThreads).toEqual([[{ id: '7', peer_id: null }]]))
    })

    it('answers again as chosen from a menu, and pages through the answers', async () => {
      rhizome.state.features = ['answer_versions']
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: said('One') }
      const { wrapper } = await mountChat()
      await actionsOf(wrapper, 1).find('[data-test="message-regenerate"]').trigger('click')
      await flushPromises()
      await vi.waitFor(() => expect(document.querySelector('[data-test="regenerate-concise"]')).not.toBeNull())
      document.querySelector('[data-test="regenerate-concise"]').click()
      await vi.waitFor(() => expect(rhizome.state.chats['spk-alice'].messages[1].versions).toHaveLength(2))
      expect(Object.values(rhizome.state.chatRuns)[0].prompt).toBe('One\n\n(Answer again, more concisely.)')
      await flushPromises()
      expect(find(wrapper, 'message-version').text()).toBe('2/2')
      expect(find(wrapper, 'message-version-next').attributes('disabled')).toBeDefined()
      await find(wrapper, 'message-version-previous').trigger('click')
      await flushPromises()
      expect(find(wrapper, 'message-version').text()).toBe('1/2')
      expect(wrapper.find('[data-message-index="1"] .chat-page__markdown').text()).toBe('You said: One')
    })

    it('deletes a message with its answer, and undoes it', async () => {
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: [...said('One'), ...said('Two')] }
      const { wrapper } = await mountChat()
      await actionsOf(wrapper, 0).find('[data-test="message-delete"]').trigger('click')
      await flushPromises()
      expect(rhizome.state.chats['spk-alice'].messages).toEqual(said('Two'))
      expect(find(wrapper, 'message-deleted').text()).toContain('Deleted')
      await find(wrapper, 'toast-undo').trigger('click')
      await flushPromises()
      expect(rhizome.state.chats['spk-alice'].messages).toEqual([...said('One'), ...said('Two')])
      expect(find(wrapper, 'message-deleted').exists()).toBe(false)
    })

    it('offers Undo for ten seconds, paused while pointed at', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      try {
        rhizome.state.chats['spk-alice'] = { revision: 1, messages: [...said('One'), ...said('Two')] }
        const { wrapper } = await mountChat()
        await actionsOf(wrapper, 0).find('[data-test="message-delete"]').trigger('click')
        await vi.waitFor(() => expect(find(wrapper, 'message-deleted').exists()).toBe(true))
        const toast = find(wrapper, 'message-deleted')
        expect(toast.find('.undo-toast__timer').attributes('style')).toContain('animation-duration: 10000ms')
        vi.advanceTimersByTime(6000)
        await toast.trigger('mouseenter')
        expect(toast.find('.undo-toast__timer').attributes('style')).toContain('animation-play-state: paused')
        vi.advanceTimersByTime(20000)
        await flushPromises()
        expect(find(wrapper, 'message-deleted').exists()).toBe(true)
        await toast.trigger('mouseleave')
        vi.advanceTimersByTime(3900)
        await flushPromises()
        expect(find(wrapper, 'message-deleted').exists()).toBe(true)
        vi.advanceTimersByTime(200)
        await flushPromises()
        expect(find(wrapper, 'message-deleted').exists()).toBe(false)
      } finally {
        vi.useRealTimers()
      }
    })
  })

  it('invites a first message in an empty conversation', async () => {
    const { wrapper } = await mountChat()
    expect(find(wrapper, 'empty').text()).toContain('Ask Iris')
    expect(find(wrapper, 'clear').exists()).toBe(false)
  })

  it('shows the conversation, rendering Iris\'s Markdown and my text as written', async () => {
    rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'user', content: '**not bold**' }, { role: 'assistant', content: '**bold**' }] }
    const { wrapper } = await mountChat()
    expect(find(wrapper, 'message-user').text()).toContain('**not bold**')
    expect(find(wrapper, 'message-assistant').find('strong').text()).toBe('bold')
  })

  it('sends on Enter and shows the answer', async () => {
    const { wrapper } = await mountChat()
    const input = wrapper.find('textarea')
    await input.setValue('Hello Iris')
    await input.trigger('keydown', { key: 'Enter' })
    await vi.waitFor(() => expect(findAll(wrapper, 'message-assistant')).toHaveLength(1))
    expect(find(wrapper, 'message-user').text()).toContain('Hello Iris')
    expect(find(wrapper, 'message-assistant').text()).toContain('You said: Hello Iris')
    expect(input.element.value).toBe('')
  })

  it('keeps Shift+Enter for a new line', async () => {
    const { wrapper } = await mountChat()
    const input = wrapper.find('textarea')
    await input.setValue('Line one')
    await input.trigger('keydown', { key: 'Enter', shiftKey: true })
    await flushPromises()
    expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(0)
  })

  it('adds a line on a touch keyboard\'s Enter, sending only from the button', async () => {
    vi.stubGlobal('matchMedia', (query) => ({ matches: query === '(pointer: coarse)' }))
    const { wrapper } = await mountChat()
    const input = wrapper.find('textarea')
    await input.setValue('Line one')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(0)
    vi.unstubAllGlobals()
  })

  it('stops a send, taking the message back into the box', async () => {
    rhizome.state.chatAnswer = null
    const { wrapper } = await mountChat()
    await wrapper.find('textarea').setValue('Oops, not yet')
    await find(wrapper, 'composer').trigger('submit')
    await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
    expect(find(wrapper, 'send').exists()).toBe(false)
    await find(wrapper, 'stop').trigger('click')
    await vi.waitFor(() => expect(wrapper.find('textarea').element.value).toBe('Oops, not yet'))
    expect(find(wrapper, 'running').exists()).toBe(false)
    expect(findAll(wrapper, 'message-user')).toHaveLength(0)
    expect(rhizome.state.chats['spk-alice'].messages).toEqual([])
    expect(find(wrapper, 'send').exists()).toBe(true)
  })

  describe('referring to thoughts', () => {
    async function attachBySearch (wrapper, words) {
      await find(wrapper, 'chat-reference-open').trigger('click')
      await flushPromises()
      vi.useFakeTimers({ shouldAdvanceTime: true })
      await find(wrapper, 'chat-reference-search').setValue(words)
      await vi.advanceTimersByTimeAsync(300)
      vi.useRealTimers()
      await vi.waitFor(() => expect(findAll(wrapper, 'chat-reference-option').length).toBeGreaterThan(0))
    }

    it('finds a thought by its words, attaches it, and sends it with the message', async () => {
      const { wrapper } = await mountChat()
      await attachBySearch(wrapper, 'river')
      expect(findAll(wrapper, 'chat-reference-option').map((o) => o.text())).toEqual(['The river is rising.'])
      await find(wrapper, 'chat-reference-option').trigger('click')
      await flushPromises()
      expect(find(wrapper, 'chat-reference-picker').exists()).toBe(false)
      expect(findAll(wrapper, 'chat-reference').map((r) => r.text())).toEqual(['The river is rising.'])

      await wrapper.find('textarea').setValue('Is this still true?')
      await find(wrapper, 'composer').trigger('submit')
      await vi.waitFor(() => expect(findAll(wrapper, 'message-assistant')).toHaveLength(1))
      const sent = rhizome.state.chats['spk-alice'].messages[0].content
      expect(sent).toBe('Is this still true?\n\nThoughts I\'m referring to:\n- [#1](/fourthought?thought=1) (statement): "The river is rising."')
      expect(findAll(wrapper, 'chat-reference')).toHaveLength(0)
      // Shown as the text, then the thought, as a thought's references are.
      const message = find(wrapper, 'message-user')
      expect(message.find('.chat-text').text()).toBe('Is this still true?')
      expect(message.findAll('[data-test="message-reference"]').map((r) => r.text())).toEqual(['The river is rising.'])
    })

    it('finds a thought by its id, and removes an attached one', async () => {
      const { wrapper } = await mountChat()
      await attachBySearch(wrapper, '3')
      expect(find(wrapper, 'chat-reference-option').text()).toBe('Will it flood the town?')
      await find(wrapper, 'chat-reference-option').trigger('keydown', { key: 'Enter' })
      await flushPromises()
      await find(wrapper, 'chat-reference-remove').trigger('click')
      expect(findAll(wrapper, 'chat-reference')).toHaveLength(0)
    })

    it('unfolds a referenced thought from the conversation, read from the node, and opens it', async () => {
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'user', content: 'See\n\nThoughts I\'m referring to:\n- [#2](/fourthought?thought=2) (reflection): "It rose."' }] }
      const { router, wrapper } = await mountChat()
      const reference = find(wrapper, 'message-reference')
      await reference.trigger('click')
      await flushPromises()
      expect(reference.attributes('aria-expanded')).toBe('true')
      expect(reference.find('[data-test="reference-meta"]').exists()).toBe(true)
      expect(router.currentRoute.value.path).toBe('/chat')
      await reference.find('[data-test="reference-open"]').trigger('click')
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/t/2'))
    })

    it('shows a thought Iris links by number while the pointer rests on it, with nothing to click but the link', async () => {
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'user', content: 'Why?' }, { role: 'assistant', content: 'Because of #2.' }] }
      const { router, wrapper } = await mountChat()
      const link = wrapper.find('.chat-page__markdown a[data-route]')
      expect(link.text()).toBe('#2')
      link.element.getBoundingClientRect = () => ({ top: 400, bottom: 420, left: 20, right: 40 })
      await link.trigger('mouseover')
      await flushPromises()
      const peek = () => wrapper.find('[data-test="thought-peek"]')
      // A pointer's shows under the link.
      expect(peek().element.style.top).toBe('426px')
      await vi.waitFor(() => expect(peek().find('[data-test="reference-meta"]').exists()).toBe(true))
      // Only shown: no button, nothing that folds it, no Open; the link opens the thought.
      const shown = peek().find('[data-test="reference"]')
      expect(shown.attributes('role')).toBeUndefined()
      expect(shown.attributes('aria-expanded')).toBeUndefined()
      expect(peek().findAll('button')).toHaveLength(0)
      await shown.trigger('click')
      expect(peek().find('[data-test="reference-meta"]').exists()).toBe(true)
      // Crossing onto it keeps it.
      vi.useFakeTimers({ shouldAdvanceTime: true })
      await link.trigger('mouseout')
      await peek().trigger('mouseenter')
      await vi.advanceTimersByTimeAsync(LEAVE_MS + 50)
      expect(peek().exists()).toBe(true)
      await peek().trigger('mouseleave')
      await vi.advanceTimersByTimeAsync(LEAVE_MS + 50)
      vi.useRealTimers()
      expect(peek().exists()).toBe(false)
      await link.trigger('click')
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/t/2'))
    })

    it('shows a linked thought while a finger presses the link, without following it', async () => {
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'user', content: 'Why?' }, { role: 'assistant', content: 'Because of #2.' }] }
      const { router, wrapper } = await mountChat()
      const link = wrapper.find('.chat-page__markdown a[data-route]')
      link.element.getBoundingClientRect = () => ({ top: 400, bottom: 420, left: 20, right: 40 })
      const peek = () => wrapper.find('[data-test="thought-peek"]')
      vi.useFakeTimers({ shouldAdvanceTime: true })
      await link.trigger('touchstart')
      await vi.advanceTimersByTimeAsync(PRESS_MS - 100)
      expect(peek().exists()).toBe(false)
      await vi.advanceTimersByTimeAsync(150)
      expect(peek().exists()).toBe(true)
      // Above the link, clear of the finger on it.
      expect(peek().element.style.bottom).not.toBe('')
      expect(peek().element.style.top).toBe('')
      // The mouse events a touch makes do not hold it open.
      await link.trigger('mouseover')
      await link.trigger('touchend')
      expect(peek().exists()).toBe(false)
      await link.trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.path).toBe('/chat')
      // A tap still follows the link.
      await link.trigger('touchstart')
      await vi.advanceTimersByTimeAsync(100)
      await link.trigger('touchend')
      vi.useRealTimers()
      expect(peek().exists()).toBe(false)
      await link.trigger('click')
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/t/2'))
    })

    it('unfolds and opens an attached thought, with Remove at the end', async () => {
      useChatStore().attach({ id: 2, type: 'reflection', thought: 'It rose.' })
      const { router, wrapper } = await mountChat()
      const reference = find(wrapper, 'chat-reference')
      await reference.trigger('click')
      await flushPromises()
      expect(reference.find('[data-test="reference-meta"]').exists()).toBe(true)
      expect(reference.find('[data-test="chat-reference-remove"]').classes()).toContain('thought-strip__action')
      await reference.find('[data-test="reference-open"]').trigger('click')
      await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/t/2'))
    })

    it('takes a stopped message back with its thoughts', async () => {
      rhizome.state.chatAnswer = null
      const { wrapper } = await mountChat()
      useChatStore().attach({ id: 2, type: 'reflection', thought: 'It rose a metre overnight.' })
      await wrapper.find('textarea').setValue('Why?')
      await find(wrapper, 'composer').trigger('submit')
      await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
      expect(findAll(wrapper, 'chat-reference')).toHaveLength(0)
      await find(wrapper, 'stop').trigger('click')
      await vi.waitFor(() => expect(wrapper.find('textarea').element.value).toBe('Why?'))
      expect(useChatStore().attached).toEqual([{ id: '2', peer_id: null, type: 'reflection', thought: 'It rose a metre overnight.' }])
    })
  })

  describe('slash commands', () => {
    const names = (wrapper) => findAll(wrapper, 'chat-command').map((c) => c.find('.text-weight-medium').text())

    it('lists them on /, filters as typed, and fills in the chosen prompt', async () => {
      const { wrapper } = await mountChat()
      const input = wrapper.find('textarea')
      await input.setValue('/')
      expect(names(wrapper)).toEqual(['/synthesize', '/challenge', '/connect', '/predict', '/stake', '/protocol', '/clear'])
      await input.setValue('/ch')
      expect(names(wrapper)).toEqual(['/challenge'])
      await input.trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(input.element.value).toBe('What are the strongest arguments and evidence against my recent thoughts?')
      expect(find(wrapper, 'chat-commands').exists()).toBe(false)
      expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(0)
    })

    it('moves through them with the arrows, and Escape puts them away', async () => {
      const { wrapper } = await mountChat()
      const input = wrapper.find('textarea')
      await input.setValue('/')
      await input.trigger('keydown', { key: 'ArrowUp' })
      expect(find(wrapper, 'chat-command').attributes('aria-selected')).toBe('false')
      expect(findAll(wrapper, 'chat-command').at(-1).attributes('aria-selected')).toBe('true')
      await input.trigger('keydown', { key: 'Escape' })
      expect(input.element.value).toBe('')
      expect(find(wrapper, 'chat-commands').exists()).toBe(false)
    })

    it('opens from its button without typing a slash, and closes the way it opened', async () => {
      const { wrapper } = await mountChat()
      const input = wrapper.find('textarea')
      const open = find(wrapper, 'chat-commands-open')
      const shown = () => vi.waitFor(() => expect(find(wrapper, 'chat-commands').exists()).toBe(true))
      const gone = () => vi.waitFor(() => expect(find(wrapper, 'chat-commands').exists()).toBe(false))
      await open.trigger('click')
      await shown()
      expect(input.element.value).toBe('')
      await vi.waitFor(() => expect(document.activeElement).toBe(find(wrapper, 'chat-commands').element))
      expect(open.attributes('aria-expanded')).toBe('true')
      // The button again.
      await open.trigger('click')
      await gone()
      // Escape, from the list.
      await open.trigger('click')
      await shown()
      find(wrapper, 'chat-commands').element.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }))
      await gone()
      // Picking one, by keyboard, focuses the input with its prompt.
      await open.trigger('click')
      await shown()
      const list = find(wrapper, 'chat-commands')
      await list.trigger('keydown', { key: 'ArrowDown' })
      await list.trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(input.element.value).toBe('What are the strongest arguments and evidence against my recent thoughts?')
      await vi.waitFor(() => expect(document.activeElement).toBe(input.element))
      await gone()
    })

    it('shares the space with the thought search: opening either closes the other', async () => {
      const { wrapper } = await mountChat()
      const commands = find(wrapper, 'chat-commands-open')
      const references = find(wrapper, 'chat-reference-open')
      const showing = (list, search) => vi.waitFor(() => {
        expect(find(wrapper, 'chat-commands').exists()).toBe(list)
        expect(find(wrapper, 'chat-reference-picker').exists()).toBe(search)
        expect(commands.attributes('aria-expanded')).toBe(String(list))
        expect(references.attributes('aria-expanded')).toBe(String(search))
      })
      await references.trigger('click')
      await showing(false, true)
      await commands.trigger('click')
      await showing(true, false)
      await references.trigger('click')
      await showing(false, true)
      // Typing a slash opens the list as its button does.
      const input = wrapper.find('textarea')
      await input.setValue('/s')
      await showing(true, false)
      await references.trigger('click')
      await showing(false, true)
      expect(input.element.value).toBe('')
      // A message being written is no command, and stays.
      await input.setValue('Is this true?')
      await commands.trigger('click')
      await references.trigger('click')
      await showing(false, true)
      expect(input.element.value).toBe('Is this true?')
    })

    it('words prompts for the attached thoughts, and integrates the referred thread', async () => {
      const { wrapper } = await mountChat()
      useChatStore().attach({ id: 2, type: 'reflection', thought: 'It rose.' })
      const input = wrapper.find('textarea')
      await input.setValue('/syn')
      await find(wrapper, 'chat-command').trigger('click')
      expect(input.element.value).toMatch(/^Synthesize these thoughts into a single understanding: .* connected prose, not a list\.$/)
      await input.setValue('/integrate')
      await input.trigger('keydown', { key: 'Enter' })
      await vi.waitFor(() => expect(rhizome.state.chats['spk-alice']?.messages[0]?.content).toBe('Integrate [this thread](/fourthought?thought=2).'))
      expect(useChatStore().attached).toEqual([])
      expect(input.element.value).toBe('')
    })

    it('asks before /clear', async () => {
      const { wrapper } = await mountChat()
      await wrapper.find('textarea').setValue('/clear')
      await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
      await vi.waitFor(() => expect(document.body.querySelector('[data-test="clear-confirm"]')).not.toBeNull())
      document.body.querySelector('[data-test="clear-confirm"]').click()
      await vi.waitFor(() => expect(document.body.querySelector('[data-test="clear-confirm"]')).toBeNull())
      wrapper.unmount()
    })
  })

  it('shows progress while Iris works, and a retry after a failure', async () => {
    rhizome.state.chatAnswer = null
    const { wrapper } = await mountChat()
    await wrapper.find('textarea').setValue('Hard question')
    await find(wrapper, 'composer').trigger('submit')
    await vi.waitFor(() => expect(find(wrapper, 'running').exists()).toBe(true))
    expect(find(wrapper, 'step').text()).toBe('Working…')
    await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
    Object.assign(Object.values(rhizome.state.chatRuns)[0], { status: 'failed', error: 'model unavailable' })
    await vi.waitFor(() => expect(find(wrapper, 'error').exists()).toBe(true), { timeout: 3000 })
    expect(find(wrapper, 'error').text()).toContain('model unavailable')
    rhizome.state.chatAnswer = () => 'Got it'
    await find(wrapper, 'retry').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'message-assistant').text()).toContain('Got it'))
  })

  it('writes the answer out as it comes, with its thinking folded above it', async () => {
    rhizome.state.chatAnswer = null
    rhizome.state.features = ['thinking', 'response_stream']
    const sockets = []
    vi.stubGlobal('WebSocket', class {
      constructor () { sockets.push(this) }
      emit (event) { this.onmessage?.({ data: JSON.stringify(event) }) }
      close () {}
    })
    const { wrapper } = await mountChat()
    await wrapper.find('textarea').setValue('How many trees?')
    await find(wrapper, 'composer').trigger('submit')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    sockets[0].emit({ type: 'reasoning_delta', delta: 'Count them.' })
    await flushPromises()
    expect(find(wrapper, 'thinking').text()).toContain('Thinking…')
    expect(find(wrapper, 'step').exists()).toBe(true)
    sockets[0].emit({ type: 'content_delta', delta: '**Three** trees' })
    await flushPromises()
    expect(find(wrapper, 'streaming').html()).toContain('<strong>Three</strong> trees')
    expect(find(wrapper, 'step').exists()).toBe(false)
    expect(find(wrapper, 'thinking').text()).toContain('Thought first')
    sockets[0].emit({ type: 'completed', result: { response: '**Three** trees.' } })
    await vi.waitFor(() => expect(find(wrapper, 'running').exists()).toBe(false))
    const answer = findAll(wrapper, 'message-assistant').at(-1)
    expect(answer.find('[data-test="message-thinking"]').text()).toContain('Thought first')
    await answer.find('[data-test="message-thinking"] .q-item').trigger('click')
    await vi.waitFor(() => expect(answer.find('.chat-page__thinking-text').text()).toBe('Count them.'))
  })

  it('keeps what the answer proposed below it, while it is written and once it is done', async () => {
    rhizome.state.chatAnswer = null
    rhizome.state.features = ['response_stream', 'stake_confirmation']
    const sockets = []
    vi.stubGlobal('WebSocket', class {
      constructor () { sockets.push(this) }
      emit (event) { this.onmessage?.({ data: JSON.stringify(event) }) }
      close () {}
    })
    const { wrapper } = await mountChat()
    await wrapper.find('textarea').setValue('Stake that.')
    await find(wrapper, 'composer').trigger('submit')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    const proposed = { id: 'p1', author: 'agent', thought: 'A thought.', type: 'statement', verity: 0.6, valence: 0 }
    sockets[0].emit({ type: 'stake_proposed', proposal: proposed })
    sockets[0].emit({ type: 'content_delta', delta: 'Proposed one' })
    await flushPromises()
    const after = (a, b) => Boolean(a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING)
    expect(after(find(wrapper, 'streaming'), find(wrapper, 'proposals'))).toBe(true)
    rhizome.state.proposals.push({ ...proposed, owner: 'spk-alice', status: 'pending' })
    sockets[0].emit({ type: 'completed', result: { response: 'Proposed one stake.' } })
    await vi.waitFor(() => expect(find(wrapper, 'running').exists()).toBe(false))
    expect(after(findAll(wrapper, 'message-assistant').at(-1), find(wrapper, 'proposals'))).toBe(true)
  })

  it('keeps a reader further up in place when the answer ends, and follows one at the bottom', async () => {
    rhizome.state.chatAnswer = null
    rhizome.state.features = ['response_stream', 'stake_confirmation']
    const sockets = []
    vi.stubGlobal('WebSocket', class {
      constructor () { sockets.push(this) }
      emit (event) { this.onmessage?.({ data: JSON.stringify(event) }) }
      close () {}
    })
    const scrolled = vi.fn()
    vi.stubGlobal('scrollTo', scrolled)
    const tall = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(5000)
    try {
      const { wrapper } = await mountChat()
      const ask = async (text) => {
        await wrapper.find('textarea').setValue(text)
        await find(wrapper, 'composer').trigger('submit')
        await vi.waitFor(() => expect(sockets.length).toBeGreaterThan(0))
      }
      // Sending follows the question down, wherever the reader was.
      window.scrollY = 0
      await ask('Stake that.')
      await vi.waitFor(() => expect(scrolled).toHaveBeenCalled())
      sockets.at(-1).emit({ type: 'content_delta', delta: 'A long answer' })
      await flushPromises()
      // Reading further up as it ends: the place is kept, also as the proposal arrives.
      scrolled.mockClear()
      sockets.at(-1).emit({ type: 'stake_proposed', proposal: { id: 'p1', author: 'agent', thought: 'A thought.', type: 'statement', verity: 0.6, valence: 0 } })
      sockets.at(-1).emit({ type: 'completed', result: { response: 'A long answer.' } })
      await vi.waitFor(() => expect(find(wrapper, 'running').exists()).toBe(false))
      await flushPromises()
      expect(scrolled).not.toHaveBeenCalled()
    } finally {
      tall.mockRestore()
      window.scrollY = 0
    }
  })

  it('has no thinking first where the node cannot think', async () => {
    const { wrapper } = await mountChat()
    await flushPromises()
    expect(find(wrapper, 'chat-think').exists()).toBe(false)
  })

  it('offers thinking first where the node can think, and remembers it', async () => {
    rhizome.state.features = ['thinking']
    const { wrapper } = await mountChat()
    await vi.waitFor(() => expect(find(wrapper, 'chat-think').exists()).toBe(true))
    expect(find(wrapper, 'chat-think').attributes('aria-pressed')).toBe('false')
    await find(wrapper, 'chat-think').trigger('click')
    expect(find(wrapper, 'chat-think').attributes('aria-pressed')).toBe('true')
    const { useSettingsStore } = await import('src/stores/settings.js')
    expect(useSettingsStore().thinkFirst).toBe(true)
  })

  it('offers a retry for a message left without an answer', async () => {
    rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'user', content: 'Still there?' }] }
    const { wrapper } = await mountChat()
    expect(find(wrapper, 'unanswered').text()).toContain("Iris hasn't answered this yet")
    await find(wrapper, 'retry').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'message-assistant').text()).toContain('You said: Still there?'))
    expect(find(wrapper, 'unanswered').exists()).toBe(false)
  })

  it('opens a linked thought in its thread', async () => {
    rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'assistant', content: 'See [this](/fourthought?thought=2).' }] }
    const { router, wrapper } = await mountChat()
    await find(wrapper, 'message-assistant').find('a').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/t/2')
  })

  it('shows a Discuss in chat prompt as a link to its thread, as Rhizome does', async () => {
    rhizome.state.chats['spk-alice'] = {
      revision: 1,
      messages: [
        { role: 'user', content: 'Integrate [this thread](/fourthought?thought=a79e9d01-c699-5c66-b1bf-d8cfa75eff7e%3A4&node=peer-1).' },
        { role: 'user', content: 'Integrate [this thread](https://elsewhere.example/).' }
      ]
    }
    const { router, wrapper } = await mountChat()
    const prompt = find(wrapper, 'thread-prompt')
    expect(prompt.text()).toBe('Integrate this thread.')
    await prompt.find('a').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/t/fourthought%3Astake%3Aa79e9d01-c699-5c66-b1bf-d8cfa75eff7e%3A4?peer=peer-1')
    expect(findAll(wrapper, 'thread-prompt')).toHaveLength(0)
  })

  it('shows New conversation as clearing where chats are not kept, and as adding where they are', async () => {
    rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'user', content: 'Old' }] }
    const lost = await mountChat()
    await flushPromises()
    expect(iconPath(find(lost.wrapper, 'clear').find('.q-icon'))).toBe(ICONS.clear_chat)
    lost.wrapper.unmount()
    useChatStore().reset()
    rhizome.state.features = ['conversations']
    const { wrapper } = await mountChat()
    await vi.waitFor(() => expect(iconPath(find(wrapper, 'clear').find('.q-icon'))).toBe(ICONS.new_chat))
  })

  it('clears the conversation after confirming', async () => {
    rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'user', content: 'Old' }] }
    const { wrapper } = await mountChat()
    await find(wrapper, 'clear').trigger('click')
    await vi.waitFor(() => expect(document.body.querySelector('[data-test="clear-confirm"]')).not.toBeNull())
    document.body.querySelector('[data-test="clear-confirm"]').click()
    await vi.waitFor(() => expect(rhizome.state.chats['spk-alice'].messages).toEqual([]))
    await vi.waitFor(() => expect(find(wrapper, 'empty').exists()).toBe(true))
  })
})

describe('ChatPage stake proposals', () => {
  const proposal = (fields = {}) => ({
    id: 'p1', owner: 'spk-alice', status: 'pending', author: 'agent', run_id: 'run1',
    thought: 'The river will crest on Friday.', type: 'prediction', domain: 'research', tier: 'local',
    verity: 0.7, valence: -0.2, reply_to: null, references: [], ...fields
  })

  beforeEach(() => { rhizome.state.features = ['stake_confirmation', 'run_cancel'] })

  it('lists what Iris proposed and saves nothing until Stake', async () => {
    rhizome.state.proposals.push(proposal(), proposal({ id: 'p2', author: 'speaker', type: 'question', thought: 'Why now?' }))
    const before = rhizome.state.entries.length
    const { wrapper } = await mountChat()
    expect(find(wrapper, 'proposals').text()).toContain('Waiting for you: 2 stakes Iris proposed')
    const cards = findAll(wrapper, 'proposal')
    expect(cards.map((c) => c.find('[data-test="proposal-heading"]').text())).toEqual([
      'Iris proposes · Prediction · Research · Local',
      'Iris proposes, as you · Question · Research · Local'
    ])
    expect(cards[1].find('[data-test="proposal-verity"] .score-meter__track--striped').exists()).toBe(true)
    expect(rhizome.state.entries).toHaveLength(before)
    expect(find(wrapper, 'unconfirmed').exists()).toBe(false)

    await cards[0].find('[data-test="proposal-stake"]').trigger('click')
    await flushPromises()
    expect(rhizome.state.entries).toHaveLength(before + 1)
    expect(rhizome.state.entries.at(-1)).toMatchObject({ thought: 'The river will crest on Friday.', speaker_id: 'spk-iris', type: 'prediction' })
    expect(findAll(wrapper, 'proposal')).toHaveLength(1)

    await find(wrapper, 'proposal-discard').trigger('click')
    await flushPromises()
    expect(find(wrapper, 'proposals').exists()).toBe(false)
    // Undo brings it back; once the offer ends, the node is told.
    const toast = () => wrapper.findAllComponents(UndoToast).find((c) => c.props('message') === 'Stake discarded')
    expect(rhizome.state.proposals[1].status).toBe('pending')
    toast().vm.$emit('undo')
    await flushPromises()
    expect(findAll(wrapper, 'proposal')).toHaveLength(1)
    await find(wrapper, 'proposal-discard').trigger('click')
    toast().vm.$emit('update:modelValue', true)
    expect(useChatStore().discarded).toEqual(['p2'])
    toast().vm.$emit('update:modelValue', false)
    await flushPromises()
    expect(rhizome.state.proposals[1].status).toBe('discarded')
    expect(rhizome.state.entries).toHaveLength(before + 1)
  })

  it('stakes them all at once, a reply after its parent, each with its edits', async () => {
    rhizome.state.proposals.push(
      proposal({ id: 'p2', thought: 'So the town should prepare.', reply_to: 'proposal:p1' }),
      proposal(),
      proposal({ id: 'p3', thought: 'The levee may hold.' })
    )
    const before = rhizome.state.entries.length
    const { wrapper } = await mountChat()
    const cards = () => findAll(wrapper, 'proposal')
    // An edit made on one goes with it.
    const third = cards().find((c) => c.text().includes('The levee may hold.'))
    await third.find('[data-test="proposal-edit"]').trigger('click')
    await third.find('[data-test="proposal-input"]').setValue('The levee will hold.')
    await find(wrapper, 'proposals-stake-all').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'proposals').exists()).toBe(false))
    const staked = rhizome.state.entries.slice(before)
    expect(staked.map((e) => e.thought)).toEqual(['The river will crest on Friday.', 'So the town should prepare.', 'The levee will hold.'])
    expect(staked[1].reply_to).toBe(staked[0].id)
  })

  it('offers Stake all only when more than one waits', async () => {
    rhizome.state.proposals.push(proposal())
    const { wrapper } = await mountChat()
    expect(find(wrapper, 'proposals').exists()).toBe(true)
    expect(find(wrapper, 'proposals-stake-all').exists()).toBe(false)
  })

  it('stakes the edited text, type, domain and tier', async () => {
    rhizome.state.proposals.push(proposal())
    const { wrapper } = await mountChat()
    await find(wrapper, 'proposal-edit').trigger('click')
    await find(wrapper, 'proposal-input').setValue('  The river may crest on Friday.  ')
    const statement = find(wrapper, 'proposal-type').findAll('button').find((b) => b.text().includes('Statement'))
    expect(statement.find('.q-icon').exists()).toBe(true)
    await statement.trigger('click')
    await find(wrapper, 'proposal-domain-tier').find('[data-tier="private"]').trigger('click')
    await find(wrapper, 'proposal-stake').trigger('click')
    await flushPromises()
    expect(rhizome.state.entries.at(-1)).toMatchObject({ thought: 'The river may crest on Friday.', type: 'statement', tier: 'private', verity: 0.7 })
    // What Iris proposed is kept beside what was staked.
    expect(rhizome.state.proposals[0]).toMatchObject({ edited: true, original: { thought: 'The river will crest on Friday.', type: 'prediction', tier: 'local' } })
  })

  it('shows what a proposal replies to and refers to, and holds a reply until its parent is staked', async () => {
    const river = rhizome.state.entries.find((e) => e.thought === 'The river is rising.')
    rhizome.state.proposals.push(
      proposal({ reply_to: river.id, references: [river.id, 2] }),
      proposal({ id: 'p2', thought: 'So the town should prepare.', type: 'statement', reply_to: 'proposal:p1', references: [] })
    )
    const { wrapper } = await mountChat()
    const cards = () => findAll(wrapper, 'proposal')
    expect(cards()[0].find('[data-test="proposal-parent"]').text()).toContain('The river is rising.')
    // Its parent shows once; the other reference beneath.
    await vi.waitFor(() => expect(cards()[0].findAll('[data-test="proposal-reference"]').map((r) => r.text())).toEqual([expect.stringContaining('It rose a metre overnight.')]))
    // The parent comes before the proposed words, the references after them.
    const html = cards()[0].html()
    expect(html.indexOf('data-test="proposal-parent"')).toBeLessThan(html.indexOf('data-test="proposal-thought"'))
    expect(html.indexOf('data-test="proposal-references"')).toBeGreaterThan(html.indexOf('data-test="proposal-thought"'))
    // The reply sits under its parent, waiting for it.
    expect(cards()[1].attributes('data-depth')).toBe('1')
    expect(cards()[1].find('[data-test="proposal-replies-to-proposal"]').text()).toContain('The river will crest on Friday.')
    expect(cards()[1].find('[data-test="proposal-stake"]').attributes('disabled')).toBeDefined()
    expect(cards()[1].find('[data-test="proposal-waits"]').exists()).toBe(true)
    // A reply is no more visible than its parent.
    await cards()[1].find('[data-test="proposal-edit"]').trigger('click')
    expect(cards()[1].find('[data-tier="global"]').attributes('disabled')).toBeDefined()
    await cards()[1].find('[data-test="proposal-edit"]').trigger('click')
    await cards()[0].find('[data-test="proposal-stake"]').trigger('click')
    await vi.waitFor(() => expect(cards()).toHaveLength(1))
    const parent = rhizome.state.entries.at(-1)
    await vi.waitFor(() => expect(cards()[0].find('[data-test="proposal-parent"]').exists()).toBe(true))
    expect(cards()[0].attributes('data-depth')).toBe('0')
    await cards()[0].find('[data-test="proposal-stake"]').trigger('click')
    await flushPromises()
    expect(rhizome.state.entries.at(-1)).toMatchObject({ thought: 'So the town should prepare.', reply_to: parent.id })
  })

  it("starts a reply at the tier of the thought it replies to, and stakes it so", async () => {
    const parent = rhizome.state.entries[0]
    parent.tier = 'private'
    rhizome.state.proposals.push(proposal({ reply_to: parent.id, tier: 'local' }))
    const { wrapper } = await mountChat()
    await vi.waitFor(() => expect(find(wrapper, 'proposal-heading').text()).toContain('Private'))
    await find(wrapper, 'proposal-stake').trigger('click')
    await flushPromises()
    expect(rhizome.state.entries.at(-1)).toMatchObject({ reply_to: parent.id, tier: 'private' })
  })

  it('starts a proposal made after private reads at private, and says why', async () => {
    const parent = rhizome.state.entries[0]
    parent.tier = 'local'
    // Iris chose Local, but read private thoughts for it.
    rhizome.state.proposals.push(proposal({ reply_to: parent.id, tier: 'local', private_context: true }))
    const { wrapper } = await mountChat()
    await vi.waitFor(() => expect(find(wrapper, 'proposal-parent').exists()).toBe(true))
    await flushPromises()
    expect(find(wrapper, 'proposal-private').text()).toContain('private thoughts')
    expect(find(wrapper, 'proposal-heading').text()).toContain('Private')
    await find(wrapper, 'proposal-stake').trigger('click')
    await flushPromises()
    expect(rhizome.state.entries.at(-1)).toMatchObject({ reply_to: parent.id, tier: 'private' })
  })

  it('lets the speaker widen a proposal made after private reads', async () => {
    const parent = rhizome.state.entries[0]
    parent.tier = 'local'
    rhizome.state.proposals.push(proposal({ reply_to: parent.id, tier: 'private', private_context: true }))
    const { wrapper } = await mountChat()
    await vi.waitFor(() => expect(find(wrapper, 'proposal-parent').exists()).toBe(true))
    await find(wrapper, 'proposal-edit').trigger('click')
    const local = find(wrapper, 'proposal-domain-tier').find('[data-tier="local"]')
    expect(local.attributes('disabled')).toBeUndefined()
    // Still no wider than the thought it replies to.
    expect(find(wrapper, 'proposal-domain-tier').find('[data-tier="global"]').attributes('disabled')).toBeDefined()
    await local.trigger('click')
    await find(wrapper, 'proposal-stake').trigger('click')
    await flushPromises()
    expect(rhizome.state.entries.at(-1)).toMatchObject({ reply_to: parent.id, tier: 'local' })
  })

  it("shows Iris's revision of an edited proposal, keeping the edits she left alone", async () => {
    rhizome.state.proposals.push(proposal())
    const { wrapper } = await mountChat()
    const { useChatStore } = await import('src/stores/chat.js')
    const chat = useChatStore()
    await find(wrapper, 'proposal-edit').trigger('click')
    await find(wrapper, 'proposal-input').setValue('The river may crest on Saturday.')
    await find(wrapper, 'proposal-domain-tier').find('[data-tier="private"]').trigger('click')
    // She changes the verity of the proposal as edited: the edited words stay, now hers too.
    Object.assign(rhizome.state.proposals[0], { thought: 'The river may crest on Saturday.', verity: 0.9, speaker_edits: { thought: 'The river may crest on Saturday.', tier: 'private' } })
    await chat.loadProposals()
    await flushPromises()
    expect(find(wrapper, 'proposal-input').element.value).toBe('The river may crest on Saturday.')
    // She rewords it: her words replace the edit; the Speaker's tier stays.
    const reworded = { thought: 'The river will crest this weekend.', verity: 0.9, speaker_edits: { tier: 'private' } }
    Object.assign(rhizome.state.proposals[0], reworded)
    await chat.loadProposals()
    await flushPromises()
    expect(find(wrapper, 'proposal-input').element.value).toBe('The river will crest this weekend.')
    expect(find(wrapper, 'proposal-heading').text()).toContain('Private')
    await find(wrapper, 'proposal-stake').trigger('click')
    await flushPromises()
    expect(rhizome.state.entries.at(-1)).toMatchObject({ thought: 'The river will crest this weekend.', tier: 'private', verity: 0.9 })
  })

  it('shows the edits the node keeps for a proposal, made in another browser', async () => {
    rhizome.state.proposals.push(proposal({ speaker_edits: { thought: 'The river may crest on Sunday.' } }))
    const { wrapper } = await mountChat()
    await vi.waitFor(() => expect(find(wrapper, 'proposal-thought').text()).toContain('The river may crest on Sunday.'))
  })

  it('keeps edits to a proposal across a refresh, until it is staked', async () => {
    rhizome.state.proposals.push(proposal())
    const first = await mountChat()
    await find(first.wrapper, 'proposal-edit').trigger('click')
    await find(first.wrapper, 'proposal-input').setValue('The river may crest on Saturday.')
    first.wrapper.unmount()
    const { useChatStore } = await import('src/stores/chat.js')
    useChatStore().reset()
    const { wrapper } = await mountChat()
    await vi.waitFor(() => expect(find(wrapper, 'proposal-input').exists()).toBe(true))
    expect(find(wrapper, 'proposal-input').element.value).toBe('The river may crest on Saturday.')
    await find(wrapper, 'proposal-stake').trigger('click')
    await vi.waitFor(() => expect(rhizome.state.entries.at(-1)).toMatchObject({ thought: 'The river may crest on Saturday.' }))
    expect(Object.keys(localStorage).filter((k) => k.startsWith('fourthought-proposal-edits:'))).toEqual([])
  })

  it('eases a proposal to its new height as its editor opens and closes', async () => {
    rhizome.state.proposals.push(proposal())
    const { wrapper } = await mountChat()
    // As tall as what it shows: the editor, or the thought and its meters.
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function () {
      return this.querySelector('[data-test="proposal-editor"]') ? 320 : 140
    })
    const animate = vi.fn(() => ({}))
    const real = HTMLElement.prototype.animate
    HTMLElement.prototype.animate = animate
    try {
      const el = find(wrapper, 'proposal').element
      const heights = () => animate.mock.calls.filter((_, i) => animate.mock.instances[i] === el).map(([frames]) => frames)
      await find(wrapper, 'proposal-edit').trigger('click')
      await vi.waitFor(() => expect(heights()).toContainEqual([{ height: '140px' }, { height: '320px' }]))
      await find(wrapper, 'proposal-edit').trigger('click')
      await vi.waitFor(() => expect(heights()).toContainEqual([{ height: '320px' }, { height: '140px' }]))
    } finally {
      HTMLElement.prototype.animate = real
      height.mockRestore()
    }
  })

  it('keeps a proposal the node refused, with its reason', async () => {
    rhizome.state.proposals.push(proposal())
    const { wrapper } = await mountChat()
    await find(wrapper, 'proposal-edit').trigger('click')
    await find(wrapper, 'proposal-input').setValue('   ')
    // The button is disabled for empty text, so ask the store as a stale click would.
    const { useChatStore } = await import('src/stores/chat.js')
    await useChatStore().stakeProposal('p1', { thought: ' ' })
    await flushPromises()
    expect(find(wrapper, 'proposal-error').text()).toBe('thought is required')
    expect(findAll(wrapper, 'proposal')).toHaveLength(1)
  })

  it('asks the node to propose, and warns where it stakes without asking', async () => {
    rhizome.state.features = []
    const { wrapper } = await mountChat()
    expect(find(wrapper, 'unconfirmed').text()).toContain("This node saves Iris's stakes without asking you first.")
    const input = wrapper.find('textarea')
    await input.setValue('Stake something')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(rhizome.state.runKwargs.at(-1)).toMatchObject({ confirm_stakes: true })
  })
})

describe('ChatPage details', () => {
  const said = (text) => [{ role: 'user', content: text }, { role: 'assistant', content: `You said: ${text}` }]
  const page = (wrapper) => wrapper.findComponent(ChatConversation)

  function fakeSockets () {
    const sockets = []
    vi.stubGlobal('WebSocket', class {
      constructor () { sockets.push(this) }
      emit (event) { this.onmessage?.({ data: JSON.stringify(event) }) }
      close () {}
    })
    return sockets
  }

  async function ask (wrapper, text) {
    await wrapper.find('textarea').setValue(text)
    await find(wrapper, 'composer').trigger('submit')
  }

  it('reads no thread from a message without content', () => {
    expect(threadPrompt(undefined)).toBeNull()
    expect(threadPrompt('Integrate [this thread](/fourthought?thought=3).')).toBe('/t/3')
  })

  it('explains each of its buttons in a tooltip', async () => {
    rhizome.state.features = ['thinking']
    rhizome.state.chats['spk-alice'] = { revision: 1, messages: said('One') }
    const { wrapper } = await mountChat()
    await vi.waitFor(() => expect(find(wrapper, 'chat-think').exists()).toBe(true))
    const turn = (i) => wrapper.findAll('[data-message-index]')[i]
    expect(await tooltip(turn(0).find('[data-test="message-edit-start"]'))).toBe('Edit and send again')
    expect(await tooltip(turn(0).find('[data-test="message-delete"]'))).toBe('Delete with its answer')
    expect(await tooltip(turn(1).find('[data-test="message-delete"]'))).toBe('Delete')
    expect(await tooltip(turn(1).find('[data-test="message-regenerate"]'))).toBe('Answer again')
    expect(await tooltip(find(wrapper, 'chat-reference-open'))).toBe('Refer Iris to a thought')
    expect(await tooltip(find(wrapper, 'chat-commands-open'))).toBe('Commands')
    expect(await tooltip(find(wrapper, 'chat-think'))).toBe('Let Iris think before answering')
    await find(wrapper, 'chat-think').trigger('click')
    expect(await tooltip(find(wrapper, 'chat-think'))).toBe("Iris thinks before answering. Slower, and only where the node's model can think")
    expect(await tooltip(find(wrapper, 'send'))).toBe('Send')
    await turn(0).find('[data-test="message-edit-start"]').trigger('click')
    expect(await tooltip(find(wrapper, 'message-edit-attach'))).toBe('Refer Iris to a thought')
    rhizome.state.chatAnswer = null
    await find(wrapper, 'message-edit-send').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'stop').exists()).toBe(true))
    expect(await tooltip(find(wrapper, 'stop'))).toBe('Stop and take the message back')
  })

  describe('when something goes wrong', () => {
    const fails = (err) => vi.spyOn(useRhizome(), 'chatRun').mockRejectedValueOnce(err)

    it('says why a message got no answer, in words for each kind of failure', async () => {
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'user', content: 'Hi' }] }
      const { wrapper } = await mountChat()
      const banner = async () => {
        await find(wrapper, 'retry').trigger('click')
        await vi.waitFor(() => expect(find(wrapper, 'error').exists()).toBe(true))
        return find(wrapper, 'error').text()
      }
      fails({ kind: 'forbidden', message: 'use_paid_models is not enabled for this account' })
      expect(await banner()).toBe('use_paid_models is not enabled for this account')
      fails({ kind: 'forbidden', message: '' })
      expect(await banner()).toBe('Iris is not enabled for this account')
      fails({ kind: 'network', message: 'Failed to fetch' })
      expect(await banner()).toBe("Can't reach your node. Try again when you're back online.")
      fails({ kind: 'server', message: '' })
      expect(await banner()).toBe("Iris couldn't answer")
      await find(wrapper, 'retry').trigger('click')
      await vi.waitFor(() => expect(find(wrapper, 'message-assistant').exists()).toBe(true))
      expect(find(wrapper, 'error').exists()).toBe(false)
      expect(page(wrapper).vm.errorText).toBe('')
    })

    it('says the conversation was reloaded after another tab changed it, offering no retry', async () => {
      const { wrapper } = await mountChat()
      rhizome.state.chats['spk-alice'] = { revision: 4, messages: [{ role: 'user', content: 'From elsewhere' }] }
      await ask(wrapper, 'Here')
      await vi.waitFor(() => expect(find(wrapper, 'error').exists()).toBe(true))
      expect(find(wrapper, 'error').text()).toBe('The conversation changed in another tab, so it was reloaded. Send your message again.')
      expect(find(wrapper, 'unanswered').exists()).toBe(false)
      expect(wrapper.find('textarea').element.value).toBe('Here')
    })

    it('puts the message back in the box when it cannot be sent, unless something new was typed meanwhile', async () => {
      const { wrapper } = await mountChat()
      server.use(...rhizome({ 'PUT /api/chat/history': () => HttpResponse.json({ error: 'disk full' }, { status: 500 }) }))
      await ask(wrapper, 'Hello')
      await vi.waitFor(() => expect(find(wrapper, 'error').text()).toBe('disk full'))
      expect(wrapper.find('textarea').element.value).toBe('Hello')

      const gate = {}
      server.use(...rhizome({
        'PUT /api/chat/history': () => new Promise((resolve) => {
          gate.release = () => resolve(HttpResponse.json({ error: 'disk full' }, { status: 500 }))
        })
      }))
      await ask(wrapper, 'Second')
      await vi.waitFor(() => expect(gate.release).toBeTypeOf('function'))
      await wrapper.find('textarea').setValue('Third')
      gate.release()
      await vi.waitFor(() => expect(useChatStore().running).toBe(false))
      await flushPromises()
      expect(wrapper.find('textarea').element.value).toBe('Third')
    })
  })

  it('sends nothing empty, and nothing more while Iris answers', async () => {
    rhizome.state.chatAnswer = null
    const { wrapper } = await mountChat()
    const puts = []
    server.events.on('request:start', ({ request }) => { if (request.method === 'PUT') puts.push(request.url) })
    await find(wrapper, 'composer').trigger('submit')
    await flushPromises()
    expect(puts).toEqual([])
    await ask(wrapper, 'First')
    await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
    await ask(wrapper, 'Second')
    await flushPromises()
    expect(puts).toHaveLength(1)
    expect(wrapper.find('textarea').element.value).toBe('Second')
    useChatStore().reset()
  })

  it('shows each step Iris takes by what it does, or by its tool, with its result', async () => {
    rhizome.state.chatAnswer = null
    const sockets = fakeSockets()
    const { wrapper } = await mountChat()
    await ask(wrapper, 'Look it up')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    sockets[0].emit({ type: 'tool_call', tool: 'fourthought_read', description: 'Reading thoughts' })
    await flushPromises()
    expect(find(wrapper, 'step').text()).toBe('Reading thoughts')
    sockets[0].emit({ type: 'tool_call', tool: 'web_search' })
    sockets[0].emit({ type: 'tool_result', tool: 'web_search', result: '3 pages' })
    await flushPromises()
    expect(find(wrapper, 'step').text()).toBe('web_search')
    await find(wrapper, 'steps').find('.q-item').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'steps').findAll('li')).toHaveLength(2))
    const [read, web] = find(wrapper, 'steps').findAll('li')
    expect(read.text()).toBe('Reading thoughts')
    expect(read.find('.chat-page__result').exists()).toBe(false)
    expect(web.find('.chat-page__result').text()).toBe('3 pages')
    expect(web.text()).toContain('web_search')
    sockets[0].emit({ type: 'completed', result: { response: 'Found.' } })
    await vi.waitFor(() => expect(find(wrapper, 'running').exists()).toBe(false))
  })

  it('follows a thought linked in the answer being written, and nothing else clicked in it', async () => {
    rhizome.state.chatAnswer = null
    const sockets = fakeSockets()
    const { router, wrapper } = await mountChat()
    await ask(wrapper, 'Which one?')
    await vi.waitFor(() => expect(sockets).toHaveLength(1))
    sockets[0].emit({ type: 'content_delta', delta: 'This one: #2, I think' })
    await flushPromises()
    await find(wrapper, 'streaming').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/chat')
    await find(wrapper, 'streaming').find('a').trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/t/2'))
    useChatStore().reset()
  })

  it('lets a finger moving off a link, or a cancelled touch, show nothing, and keeps the link menu away', async () => {
    rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'user', content: 'Why?' }, { role: 'assistant', content: 'Because of #2.' }] }
    const { wrapper } = await mountChat()
    const link = wrapper.find('.chat-page__markdown a[data-route]')
    link.element.getBoundingClientRect = () => ({ top: 400, bottom: 420, left: 20, right: 40 })
    const peek = () => wrapper.find('[data-test="thought-peek"]')
    vi.useFakeTimers({ shouldAdvanceTime: true })
    for (const end of ['touchmove', 'touchcancel']) {
      await link.trigger('touchstart')
      await link.trigger(end)
      await vi.advanceTimersByTimeAsync(PRESS_MS + 50)
      expect(peek().exists()).toBe(false)
    }
    vi.useRealTimers()
    const onLink = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    link.element.dispatchEvent(onLink)
    expect(onLink.defaultPrevented).toBe(true)
    const beside = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    wrapper.find('.chat-page__markdown').element.dispatchEvent(beside)
    expect(beside.defaultPrevented).toBe(false)
  })

  describe('on a phone', () => {
    it('gives a finger full-size buttons by each message', async () => {
      vi.stubGlobal('matchMedia', (query) => ({ matches: query === '(pointer: coarse)' }))
      rhizome.state.features = ['answer_versions']
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'user', content: 'One' }, { role: 'assistant', content: 'A', versions: [{ content: 'A' }, { content: 'B' }] }] }
      const { wrapper } = await mountChat()
      const sizes = findAll(wrapper, 'message-actions').flatMap((a) => a.findAllComponents(QBtn).map((b) => b.props('size')))
      expect(sizes).toHaveLength(6)
      expect(new Set(sizes)).toEqual(new Set(['md']))
    })

    it('takes a browser without media queries for one with a mouse', async () => {
      vi.stubGlobal('matchMedia', undefined)
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: said('One') }
      const { wrapper } = await mountChat()
      expect(new Set(find(wrapper, 'message-actions').findAllComponents(QBtn).map((b) => b.props('size')))).toEqual(new Set(['12px']))
      await wrapper.find('textarea').setValue('Two')
      await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
      await vi.waitFor(() => expect(findAll(wrapper, 'message-assistant')).toHaveLength(2))
    })

    it('lists the commands roomily, with the help on its own line', async () => {
      Screen.lt.sm = true
      try {
        const { wrapper } = await mountChat()
        await wrapper.find('textarea').setValue('/cl')
        const [clear] = findAll(wrapper, 'chat-command')
        expect(clear.findAll('.q-item__label').map((l) => l.text())).toEqual(['/clear', 'Start a new conversation'])
        expect(clear.classes()).not.toContain('q-item--dense')
      } finally {
        Screen.lt.sm = false
      }
    })
  })

  it('pages on to a later answer', async () => {
    rhizome.state.features = ['answer_versions']
    rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'user', content: 'One' }, { role: 'assistant', content: 'A', versions: [{ content: 'A' }, { content: 'B' }] }] }
    const { wrapper } = await mountChat()
    expect(find(wrapper, 'message-version').text()).toBe('1/2')
    await find(wrapper, 'message-version-next').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'message-version').text()).toBe('2/2'))
    expect(wrapper.find('[data-message-index="1"] .chat-page__markdown').text()).toBe('B')
    // An answer without versions counts as its first.
    expect(page(wrapper).vm.versionOf({ content: 'C' })).toBe(0)
  })

  it('answers again as asked in words, by Enter or by its button, and forgets the words when the menu closes', async () => {
    rhizome.state.chats['spk-alice'] = { revision: 1, messages: said('One') }
    const { wrapper } = await mountChat()
    const body = new DOMWrapper(document.body)
    const hint = () => body.find('[data-test="regenerate-hint"]')
    const open = async () => {
      await find(wrapper, 'message-regenerate').trigger('click')
      await vi.waitFor(() => expect(hint().exists()).toBe(true))
    }
    const asked = () => Object.values(rhizome.state.chatRuns).map((r) => r.prompt)

    await open()
    await hint().trigger('keydown', { key: 'Enter' })
    await hint().setValue('in French')
    await hint().trigger('keydown', { key: 'Enter' })
    await vi.waitFor(() => expect(asked()).toEqual(['One\n\n(in French)']))
    await vi.waitFor(() => expect(find(wrapper, 'message-regenerate').exists()).toBe(true))

    await open()
    expect(hint().element.value).toBe('')
    await hint().setValue('shorter')
    const menu = find(wrapper, 'message-regenerate').findComponent(QMenu)
    menu.vm.hide()
    await vi.waitFor(() => expect(menu.emitted('hide')).toHaveLength(1))
    await open()
    expect(hint().element.value).toBe('')
    await hint().setValue('as a poem')
    await body.find('[data-test="regenerate-hint-send"]').trigger('click')
    await vi.waitFor(() => expect(asked()).toEqual(['One\n\n(in French)', 'One\n\n(as a poem)']))
  })

  describe('slash commands, further', () => {
    const key = (el, name) => {
      const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })
      el.dispatchEvent(event)
      return event
    }
    const names = (wrapper) => findAll(wrapper, 'chat-command').map((c) => c.find('.text-weight-medium').text())
    const selected = (wrapper) => findAll(wrapper, 'chat-command').findIndex((c) => c.attributes('aria-selected') === 'true')

    it('leaves the keys alone while no commands are listed', async () => {
      const { wrapper } = await mountChat()
      const input = wrapper.find('textarea')
      await input.setValue('Hello')
      for (const name of ['ArrowDown', 'ArrowUp', 'Tab', 'Escape']) expect(key(input.element, name).defaultPrevented).toBe(false)
      expect(input.element.value).toBe('Hello')
    })

    it('says when no command matches', async () => {
      const { wrapper } = await mountChat()
      await wrapper.find('textarea').setValue('/zz')
      expect(find(wrapper, 'chat-command-none').text()).toBe('No commands match')
      expect(findAll(wrapper, 'chat-command')).toHaveLength(0)
    })

    it('moves with the arrows in the box and in the list and with the pointer, and Tab takes the one marked', async () => {
      const { wrapper } = await mountChat()
      const input = wrapper.find('textarea')
      await input.setValue('/')
      await input.trigger('keydown', { key: 'ArrowDown' })
      expect(selected(wrapper)).toBe(1)
      await find(wrapper, 'chat-commands').trigger('keydown', { key: 'ArrowUp' })
      expect(selected(wrapper)).toBe(0)
      const third = findAll(wrapper, 'chat-command')[2]
      await third.trigger('mouseenter')
      expect(selected(wrapper)).toBe(2)
      // Pressing on one keeps the focus in the box.
      expect(key(third.element, 'x').defaultPrevented).toBe(false)
      const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
      third.element.dispatchEvent(press)
      expect(press.defaultPrevented).toBe(true)
      await input.trigger('keydown', { key: 'Tab' })
      await flushPromises()
      expect(names(wrapper)).toEqual([])
      expect(input.element.value).toBe('Find thoughts on this node that support, contradict, or extend my recent thoughts, and link them.')
    })

    it('takes nothing on Enter when the command marked has just left the list', async () => {
      const { wrapper } = await mountChat()
      const input = wrapper.find('textarea')
      await input.setValue('/')
      await input.trigger('keydown', { key: 'ArrowUp' })
      expect(selected(wrapper)).toBe(6)
      input.element.value = '/cl'
      input.element.dispatchEvent(new Event('input'))
      key(input.element, 'Enter')
      await flushPromises()
      expect(input.element.value).toBe('/cl')
      expect(document.body.querySelector('[data-test="clear-confirm"]')).toBeNull()
      expect(names(wrapper)).toEqual(['/clear'])
    })

    it('puts the list away with its close button, and the slash with it', async () => {
      const { wrapper } = await mountChat()
      const input = wrapper.find('textarea')
      await input.setValue('/')
      await find(wrapper, 'chat-commands-panel-close').trigger('click')
      await flushPromises()
      expect(input.element.value).toBe('')
      await vi.waitFor(() => expect(find(wrapper, 'chat-commands').exists()).toBe(false))
      // With nothing open, Escape in the box is left to the page.
      const escape = new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true })
      const left = vi.spyOn(escape, 'stopPropagation')
      input.element.dispatchEvent(escape)
      expect(left).not.toHaveBeenCalled()
    })

    it('integrates nothing while Iris answers, and keeps the thought when the node refuses its thread', async () => {
      rhizome.state.chatAnswer = null
      const { wrapper } = await mountChat()
      const chat = useChatStore()
      const input = wrapper.find('textarea')
      await ask(wrapper, 'Busy')
      await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
      chat.attach({ id: 2, type: 'reflection', thought: 'It rose.' })
      await input.setValue('/integrate')
      await input.trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(chat.attached.map((r) => r.id)).toEqual(['2'])
      expect(chat.messages).toEqual([{ role: 'user', content: 'Busy' }])

      // Its run over, the page finds none to join.
      Object.values(rhizome.state.chatRuns)[0].status = 'failed'
      chat.reset()
      await chat.load()
      await vi.waitFor(() => expect(chat.joining).toBe(false))
      chat.attach({ id: 404, type: 'statement', thought: 'Gone.' })
      await input.setValue('/integrate')
      await input.trigger('keydown', { key: 'Enter' })
      await vi.waitFor(() => expect(find(wrapper, 'error').exists()).toBe(true))
      expect(chat.attached).toEqual([{ id: '404', peer_id: null, type: 'statement', thought: 'Gone.' }])
      expect(input.element.value).toBe('')
    })
  })


  describe('editing, further', () => {
    const turn = (wrapper, i) => wrapper.findAll('[data-message-index]')[i]
    const editInput = (wrapper) => wrapper.find('[data-test="message-edit"] textarea')
    const key = (el, name) => el.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }))

    it('sends an edit on Enter, and only with text', async () => {
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: said('One') }
      const { wrapper } = await mountChat()
      await turn(wrapper, 0).find('[data-test="message-edit-start"]').trigger('click')
      await editInput(wrapper).setValue('   ')
      await editInput(wrapper).trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(find(wrapper, 'message-edit').exists()).toBe(true)
      await editInput(wrapper).setValue('Changed')
      await editInput(wrapper).trigger('keydown', { key: 'Enter' })
      await vi.waitFor(() => expect(rhizome.state.chats['spk-alice'].messages).toEqual(said('Changed')))
    })

    it('keeps the conversation when an edit cannot be sent', async () => {
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: said('One') }
      const { wrapper } = await mountChat()
      await turn(wrapper, 0).find('[data-test="message-edit-start"]').trigger('click')
      await editInput(wrapper).setValue('Changed')
      server.use(...rhizome({ 'PUT /api/chat/history': () => HttpResponse.json({ error: 'disk full' }, { status: 500 }) }))
      await find(wrapper, 'message-edit-send').trigger('click')
      await vi.waitFor(() => expect(find(wrapper, 'error').text()).toBe('disk full'))
      expect(find(wrapper, 'message-edit').exists()).toBe(false)
      expect(rhizome.state.chats['spk-alice'].messages).toEqual(said('One'))
    })

    it('edits one message at a time, however often its button is pressed, and closes once however often Escape is', async () => {
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: [...said('One'), ...said('Two')] }
      const { wrapper } = await mountChat()
      await turn(wrapper, 0).find('[data-test="message-edit-start"]').trigger('click')
      await turn(wrapper, 2).find('[data-test="message-edit-start"]').trigger('click')
      expect(findAll(wrapper, 'message-edit')).toHaveLength(1)
      expect(editInput(wrapper).element.value).toBe('Two')
      key(editInput(wrapper).element, 'Escape')
      key(editInput(wrapper).element, 'Escape')
      await flushPromises()
      expect(find(wrapper, 'message-edit').exists()).toBe(false)
      const start = turn(wrapper, 0).find('[data-test="message-edit-start"]').element
      start.click()
      start.click()
      await flushPromises()
      expect(findAll(wrapper, 'message-edit')).toHaveLength(1)
      expect(editInput(wrapper).element.value).toBe('One')
    })

    it('edits a message even where it cannot be measured to ease its change of size', async () => {
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: said('One') }
      rhizome.signIn('alice')
      await useSessionStore().init()
      const router = memoryRouter([{ path: '/chat', component: ChatPage }])
      await router.push('/chat')
      // Not in the document, so no message can be found to measure.
      const wrapper = mount({ render: () => h(RouterView) }, { global: { plugins: plugins(router) } })
      await flushPromises()
      await turn(wrapper, 0).find('[data-test="message-edit-start"]').trigger('click')
      expect(find(wrapper, 'message-edit').exists()).toBe(true)
      await find(wrapper, 'message-edit-cancel').trigger('click')
      expect(find(wrapper, 'message-edit').exists()).toBe(false)
    })

    it('scrolls the form being edited into view as far as it needs to, also as its thoughts open', async () => {
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: said('One') }
      const scrolled = vi.fn()
      vi.stubGlobal('scrollBy', scrolled)
      const { wrapper } = await mountChat()
      const bottom = wrapper.find('.chat-page__bottom').element
      bottom.getBoundingClientRect = () => ({ top: 700, bottom: 768 })
      await turn(wrapper, 0).find('[data-test="message-edit-start"]').trigger('click')
      const form = find(wrapper, 'message-edit').element
      // In view: left as it is.
      form.getBoundingClientRect = () => ({ top: 100, bottom: 200 })
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS + 50))
      expect(scrolled).not.toHaveBeenCalled()
      // Under the composer once its thoughts open: brought up above it.
      form.getBoundingClientRect = () => ({ top: 600, bottom: 760 })
      await find(wrapper, 'message-edit-attach').trigger('click')
      await vi.waitFor(() => expect(scrolled).toHaveBeenCalledWith({ top: 72, behavior: 'smooth' }), { timeout: 1000 })
    })
  })

  describe('stopping, further', () => {
    it('keeps what was typed since sending when the send is stopped', async () => {
      rhizome.state.chatAnswer = null
      const { wrapper } = await mountChat()
      await ask(wrapper, 'Oops')
      await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
      await wrapper.find('textarea').setValue('Something else')
      await find(wrapper, 'stop').trigger('click')
      await vi.waitFor(() => expect(find(wrapper, 'running').exists()).toBe(false))
      await flushPromises()
      expect(wrapper.find('textarea').element.value).toBe('Something else')
      expect(rhizome.state.chats['spk-alice'].messages).toEqual([])
    })

    it('takes no thread integration back into the box', async () => {
      rhizome.state.chatAnswer = null
      const { wrapper } = await mountChat()
      useChatStore().attach({ id: 2, type: 'reflection', thought: 'It rose.' })
      await wrapper.find('textarea').setValue('/integrate')
      await wrapper.find('textarea').trigger('keydown', { key: 'Enter' })
      await vi.waitFor(() => expect(Object.keys(rhizome.state.chatRuns)).toHaveLength(1))
      await find(wrapper, 'stop').trigger('click')
      await vi.waitFor(() => expect(find(wrapper, 'running').exists()).toBe(false))
      await flushPromises()
      expect(wrapper.find('textarea').element.value).toBe('')
      expect(useChatStore().attached).toEqual([])
    })
  })

  it('drops the offer to undo only once the toast closes', async () => {
    rhizome.state.chats['spk-alice'] = { revision: 1, messages: said('One') }
    const { wrapper } = await mountChat()
    await find(wrapper, 'message-delete').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'message-deleted').exists()).toBe(true))
    const toast = wrapper.findComponent(UndoToast)
    toast.vm.$emit('update:modelValue', true)
    expect(useChatStore().removed).not.toBeNull()
    toast.vm.$emit('update:modelValue', false)
    expect(useChatStore().removed).toBeNull()
  })

  describe('once the session is known', () => {
    async function mountUnknown () {
      rhizome.signIn('alice')
      const router = memoryRouter([{ path: '/chat', component: ChatPage }])
      await router.push('/chat')
      const wrapper = mount({ render: () => h(RouterView) }, { attachTo: document.body, global: { plugins: plugins(router) } })
      await flushPromises()
      return wrapper
    }

    it('loads the conversation once the speaker may chat, and not again', async () => {
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: said('One') }
      const reads = []
      server.events.on('request:start', ({ request }) => { if (new URL(request.url).pathname === '/api/chat/history' && request.method === 'GET') reads.push(1) })
      const wrapper = await mountUnknown()
      expect(find(wrapper, 'not-allowed').exists()).toBe(true)
      const session = useSessionStore()
      await session.init()
      await vi.waitFor(() => expect(findAll(wrapper, 'message-assistant')).toHaveLength(1))
      session.expire()
      await flushPromises()
      expect(find(wrapper, 'not-allowed').exists()).toBe(true)
      await session.login('alice', 'correct horse battery')
      await flushPromises()
      expect(findAll(wrapper, 'message-assistant')).toHaveLength(1)
      expect(reads).toHaveLength(1)
    })

    it('does not load again a conversation already being loaded', async () => {
      const gate = {}
      server.use(...rhizome({
        'GET /api/chat/history': () => new Promise((resolve) => {
          gate.release = () => resolve(HttpResponse.json({ speaker_id: 'spk-alice', revision: 1, messages: said('One') }))
        })
      }))
      const wrapper = await mountUnknown()
      const loading = useChatStore().load()
      await vi.waitFor(() => expect(gate.release).toBeTypeOf('function'))
      const first = gate.release
      await useSessionStore().init()
      await flushPromises()
      expect(gate.release).toBe(first)
      first()
      await loading
      await vi.waitFor(() => expect(findAll(wrapper, 'message-assistant')).toHaveLength(1))
    })
  })

  describe("the reader's place", () => {
    const rect = (top, height = 90) => ({ top, bottom: top + height, left: 0, right: 0, width: 0, height, x: 0, y: top })
    let layout
    beforeEach(() => {
      sessionStorage.clear()
      layout = { header: 50, turn: (i) => i * 100 - 130 }
      vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(5000)
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () {
        if (this.dataset?.messageIndex !== undefined) return rect(layout.turn(Number(this.dataset.messageIndex)))
        if (this.classList.contains('chat-page__header')) return rect(0, layout.header)
        return rect(0, 0)
      })
      vi.stubGlobal('scrollTo', vi.fn())
      vi.stubGlobal('scrollBy', vi.fn())
    })
    afterEach(() => {
      sessionStorage.clear()
      window.scrollY = 0
    })

    const stored = () => JSON.parse(sessionStorage.getItem('jot:places') ?? 'null')?.chat?.conversation ?? null
    const scroll = () => window.dispatchEvent(new Event('scroll'))
    const settle = () => new Promise((resolve) => setTimeout(resolve, 200))

    it('keeps the message at the top of the view, and puts the reader back there on return', async () => {
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: [...said('One'), ...said('Two')] }
      const { wrapper } = await mountChat()
      window.scrollY = 1000
      scroll()
      // Its bottom is the first below the header: 100 - 130 + 90 > 50.
      await vi.waitFor(() => expect(stored()).toEqual({ index: 1, offset: -80, count: 4 }))
      wrapper.unmount()

      layout.turn = (i) => i * 100 + 60
      window.scrollBy.mockClear()
      const back = await mountChat()
      await vi.waitFor(() => expect(window.scrollBy).toHaveBeenCalledWith({ left: 0, top: 190 }))
      back.wrapper.unmount()
    })

    it('keeps the bottom as the place when the reader is there, or above every message', async () => {
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: said('One') }
      await mountChat()
      window.scrollY = 1000
      scroll()
      await vi.waitFor(() => expect(stored()).not.toBeNull())
      window.scrollY = 5000
      scroll()
      await vi.waitFor(() => expect(stored()).toBeNull())
      window.scrollY = 1000
      scroll()
      await vi.waitFor(() => expect(stored()).not.toBeNull())
      layout.turn = () => -500
      scroll()
      await vi.waitFor(() => expect(stored()).toBeNull())
    })

    it('notes no place before the conversation is placed, or where chat is not allowed', async () => {
      const gate = {}
      server.use(...rhizome({
        'GET /api/chat/history': () => new Promise((resolve) => {
          gate.release = () => resolve(HttpResponse.json({ speaker_id: 'spk-alice', revision: 1, messages: said('One') }))
        })
      }))
      window.scrollY = 1000
      const { wrapper } = await mountChat()
      await vi.waitFor(() => expect(gate.release).toBeTypeOf('function'))
      scroll()
      await settle()
      expect(sessionStorage.getItem('jot:places')).toBeNull()
      gate.release()
      await flushPromises()
      wrapper.unmount()
      useChatStore().reset()

      await mountChat('reader')
      scroll()
      await settle()
      expect(sessionStorage.getItem('jot:places')).toBeNull()
    })

    it('goes to the bottom of a conversation shorter than the one the place was kept in', async () => {
      rhizome.state.chats['spk-alice'] = { revision: 1, messages: said('One') }
      const first = await mountChat()
      storePlace('chat', 'conversation', { index: 3, offset: 0, count: 4 })
      first.wrapper.unmount()
      window.scrollTo.mockClear()
      await mountChat()
      await vi.waitFor(() => expect(window.scrollTo).toHaveBeenCalledWith({ left: 0, top: 5000 }))
      expect(window.scrollBy).not.toHaveBeenCalled()
    })

    it('measures the page by the document where the browser names no scrolling element', async () => {
      Object.defineProperty(document, 'scrollingElement', { configurable: true, get: () => null })
      try {
        await mountChat()
        await vi.waitFor(() => expect(window.scrollTo).toHaveBeenCalledWith({ left: 0, top: 5000 }))
      } finally {
        delete document.scrollingElement
      }
    })
  })

})

describe("ChatPage with the node's review queue", () => {
  const entry = (id) => ({ id, status: 'pending', payload: { thought: `Proposed ${id}.`, type: 'statement', domain: 'cognicism', tier: 'local', verity: 0.7, valence: 0.1, reply_to: null, references: [], author: 'agent' } })

  it('discards all it holds once the offer to undo is over', async () => {
    rhizome.state.stakeQueue = { conversation_id: 'c1', review: true, entries: [entry('a'), entry('b')] }
    const { wrapper } = await mountChat()
    await vi.waitFor(() => expect(findAll(wrapper, 'proposal')).toHaveLength(2))
    expect(find(wrapper, 'unconfirmed').exists()).toBe(false)
    await find(wrapper, 'proposals-discard-all').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'proposals').exists()).toBe(false))
    expect(find(wrapper, 'proposal-discarded').text()).toContain('2 stakes discarded')
    expect(rhizome.state.stakeQueue.entries).toHaveLength(2)
    // Leaving the page ends it.
    wrapper.unmount()
    await vi.waitFor(() => expect(rhizome.state.stakeQueue.entries).toEqual([]))
  })

  it('offers to be asked first where Iris stakes at once', async () => {
    rhizome.state.stakeQueue = { conversation_id: 'c1', review: false, entries: [] }
    const { wrapper } = await mountChat()
    await vi.waitFor(() => expect(find(wrapper, 'unconfirmed').text()).toContain('Iris stakes without asking you first.'))
    await find(wrapper, 'ask-first').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'unconfirmed').exists()).toBe(false))
    expect(rhizome.state.stakeQueue.review).toBe(true)
  })
})

describe('ChatPage with documents', () => {
  const file = (name, words = name) => new File([words], name, { type: 'text/plain' })
  const doc = (id, name) => ({ id, name, bytes: 2048, warnings: [] })
  const body = (name) => document.querySelector(`[data-test="${name}"]`)
  const pickFiles = async (wrapper, ...files) => {
    const picker = find(wrapper, 'chat-document-picker')
    Object.defineProperty(picker.element, 'files', { value: files, configurable: true })
    await picker.trigger('change')
  }
  beforeEach(() => { rhizome.state.documents = [doc('d1', 'plan.pdf')] })
  afterEach(() => sessionStorage.clear())

  it('has none to add on a node that does not take them', async () => {
    rhizome.state.documents = null
    const { wrapper } = await mountChat()
    await flushPromises()
    expect(find(wrapper, 'chat-documents-open').exists()).toBe(false)
    const event = new Event('dragover', { cancelable: true, bubbles: true })
    event.dataTransfer = { types: ['Files'] }
    wrapper.find('.chat-page').element.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(false)
  })

  it('lists them, adds more, and removes one', async () => {
    const { wrapper } = await mountChat()
    await vi.waitFor(() => expect(find(wrapper, 'chat-documents-count').text()).toBe('1'))
    await find(wrapper, 'chat-documents-open').trigger('click')
    expect(find(wrapper, 'chat-document').text()).toContain('plan.pdf')
    expect(find(wrapper, 'chat-document').text()).toContain('2.0KB')
    // Only a recording's transcript has something to review.
    expect(find(wrapper, 'chat-document-review').exists()).toBe(false)
    const opened = vi.spyOn(find(wrapper, 'chat-document-picker').element, 'click').mockImplementation(() => {})
    await find(wrapper, 'chat-document-add').trigger('click')
    expect(opened).toHaveBeenCalled()
    await pickFiles(wrapper, file('notes.txt', 'A scan'), file('empty.txt', ''))
    await vi.waitFor(() => expect(findAll(wrapper, 'chat-document')).toHaveLength(2))
    await vi.waitFor(() => expect(findAll(wrapper, 'chat-document-problem').map((p) => p.text())).toEqual(['notes.txt: Some pages have no text', 'empty.txt: Choose a nonempty document no larger than 20 MB']))
    rhizome.state.documents = rhizome.state.documents.slice(1)
    await findAll(wrapper, 'chat-document-remove')[0].trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'chat-document-problem').text()).toBe('Document not found'))
    expect(findAll(wrapper, 'chat-document')).toHaveLength(1)
    await find(wrapper, 'chat-documents-close').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'chat-documents').exists()).toBe(false))
  })

  it('shows one of the documents, the thought search, the commands, and the recording at a time', async () => {
    fakeSpeech()
    const { wrapper } = await mountChat()
    await vi.waitFor(() => expect(find(wrapper, 'chat-documents-open').exists()).toBe(true))
    const shown = () => ['chat-documents-open', 'chat-reference-open', 'chat-commands-open', 'chat-record'].map((name) => find(wrapper, name).attributes('aria-expanded'))
    for (const [name, expected] of [
      ['chat-documents-open', ['true', 'false', 'false', 'false']],
      ['chat-reference-open', ['false', 'true', 'false', 'false']],
      ['chat-record', ['false', 'false', 'false', 'true']],
      // It records on beneath another.
      ['chat-documents-open', ['true', 'false', 'false', 'false']],
      ['chat-commands-open', ['false', 'false', 'true', 'false']],
      ['chat-documents-open', ['true', 'false', 'false', 'false']],
      ['chat-documents-open', ['false', 'false', 'false', 'false']]
    ]) {
      await find(wrapper, name).trigger('click')
      await flushPromises()
      expect(shown()).toEqual(expected)
    }
    expect(find(wrapper, 'chat-record').attributes('aria-label')).toBe('Stop recording')
    // Each closes with its button and with Escape, alike.
    for (const [name, panel] of [['chat-documents-open', 'chat-documents'], ['chat-reference-open', 'chat-reference-picker'], ['chat-commands-open', 'chat-commands-panel']]) {
      for (const close of [() => find(wrapper, `${panel}-close`).trigger('click'), () => find(wrapper, panel).trigger('keydown', { key: 'Escape' })]) {
        await find(wrapper, name).trigger('click')
        await close()
        await vi.waitFor(() => expect(find(wrapper, panel).exists()).toBe(false))
      }
    }
  })

  it('adds files dropped on the page', async () => {
    const { wrapper } = await mountChat()
    await vi.waitFor(() => expect(find(wrapper, 'chat-documents-open').exists()).toBe(true))
    const page = wrapper.find('.chat-page')
    await page.trigger('dragover', { dataTransfer: { types: ['text/plain'] } })
    await page.trigger('drop', { dataTransfer: { files: [file('ignored.txt')] } })
    expect(page.classes()).not.toContain('chat-page--dropping')
    await page.trigger('dragover', { dataTransfer: { types: ['Files'] } })
    expect(page.classes()).toContain('chat-page--dropping')
    await page.trigger('dragleave')
    expect(page.classes()).not.toContain('chat-page--dropping')
    await page.trigger('dragover', { dataTransfer: { types: ['Files'] } })
    await page.trigger('drop', { dataTransfer: { files: [file('dropped.txt')] } })
    await vi.waitFor(() => expect(findAll(wrapper, 'chat-document').map((d) => d.text())).toEqual([expect.stringContaining('plan.pdf'), expect.stringContaining('dropped.txt')]))
  })

  it('removes them with the conversation, once that is cleared', async () => {
    rhizome.state.chats['spk-alice'] = { revision: 1, messages: [{ role: 'user', content: 'Hi' }, { role: 'assistant', content: 'Hello' }] }
    const { wrapper } = await mountChat()
    await vi.waitFor(() => expect(find(wrapper, 'chat-documents-count').exists()).toBe(true))
    await find(wrapper, 'clear').trigger('click')
    await vi.waitFor(() => expect(body('clear-confirm')).not.toBeNull())
    expect(document.body.textContent).toContain('Its documents are removed too.')
    server.use(...rhizome({ 'PUT /api/chat/history': () => HttpResponse.json({ error: 'busy' }, { status: 503 }) }))
    body('clear-confirm').click()
    await vi.waitFor(() => expect(find(wrapper, 'error').exists()).toBe(true))
    expect(rhizome.state.documents).toHaveLength(1)
    server.resetHandlers()
    await find(wrapper, 'clear').trigger('click')
    await vi.waitFor(() => expect(body('clear-confirm')).not.toBeNull())
    body('clear-confirm').click()
    await vi.waitFor(() => expect(rhizome.state.documents).toEqual([]))
  })

  it('reviews a transcript kept from before', async () => {
    rhizome.state.documents = [doc('t1', 'Transcript-1.txt')]
    const { wrapper } = await mountChat()
    await vi.waitFor(() => expect(find(wrapper, 'chat-documents-open').exists()).toBe(true))
    const button = (name) => wrapper.findAllComponents(QBtn).find((b) => b.attributes('data-test') === name)
    expect(await tooltip(button('chat-documents-open'))).toBe('Documents for Iris')
    await find(wrapper, 'chat-documents-open').trigger('click')
    expect(await tooltip(button('chat-document-review'))).toBe('Have Iris propose thoughts from this recording')
    await find(wrapper, 'chat-document-review').trigger('click')
    await vi.waitFor(() => expect(rhizome.state.recordings).toEqual(['t1']))
  })

  describe('recording', () => {
    let speech
    beforeEach(() => { speech = fakeSpeech() })
    const ready = async () => {
      const mounted = await mountChat()
      await vi.waitFor(() => expect(find(mounted.wrapper, 'chat-record').exists()).toBe(true))
      return mounted
    }
    const record = async (wrapper) => {
      await find(wrapper, 'chat-record').trigger('click')
      await vi.waitFor(() => expect(find(wrapper, 'chat-record').attributes('aria-label')).toBe('Stop recording'))
    }

    it('is saved as a document, which Iris reviews', async () => {
      const { wrapper } = await ready()
      expect(find(wrapper, 'composer').find('.chat-page__input [data-test="chat-record"]').exists()).toBe(true)
      const button = () => wrapper.findAllComponents(QBtn).find((b) => b.attributes('data-test') === 'chat-record')
      expect(await tooltip(button())).toBe('Record what you say')
      await record(wrapper)
      expect(await tooltip(button())).toBe('Stop recording')
      expect(find(wrapper, 'recorder-hint').text()).toContain('Iris proposes thoughts from it')
      speech.hear(['The river rose.', true])
      await flushPromises()
      expect(find(wrapper, 'recorder-words').element.value).toBe('The river rose.\n')
      await find(wrapper, 'chat-record').trigger('click')
      await vi.waitFor(() => expect(rhizome.state.recordings).toHaveLength(1))
      expect(rhizome.state.documents.at(-1)).toMatchObject({ id: rhizome.state.recordings[0], name: expect.stringMatching(/^Transcript-.+\.txt$/), text: 'The river rose.' })
      await vi.waitFor(() => expect(find(wrapper, 'chat-recorder').exists()).toBe(false))
    })

    it('stops from its panel, too', async () => {
      const { wrapper } = await ready()
      await record(wrapper)
      speech.hear(['The river rose.', true])
      await flushPromises()
      await find(wrapper, 'recorder-stop').trigger('click')
      await vi.waitFor(() => expect(rhizome.state.recordings).toHaveLength(1))
    })

    it('waits among the documents while Iris is answering', async () => {
      rhizome.state.chatAnswer = null
      const { wrapper } = await ready()
      await record(wrapper)
      speech.hear(['The river rose.', true])
      useChatStore().send('Hello')
      await find(wrapper, 'chat-record').trigger('click')
      await vi.waitFor(() => expect(find(wrapper, 'chat-document-review').attributes('disabled')).toBeDefined())
      expect(rhizome.state.recordings).toEqual([])
      useChatStore().reset()
    })

    it('that is not saved can be changed, saved again, or discarded', async () => {
      const { wrapper } = await ready()
      server.use(...rhizome({ 'POST /api/chat/documents': () => HttpResponse.json({ error: 'full' }, { status: 400 }) }))
      await record(wrapper)
      speech.hear(['The river rose.', true])
      await find(wrapper, 'chat-record').trigger('click')
      await vi.waitFor(() => expect(find(wrapper, 'recorder-hint').text()).toBe("This recording isn't saved yet."))
      expect(find(wrapper, 'recorder-unsaved').text()).toContain('full')
      // Put aside and taken up again, it is still there.
      await find(wrapper, 'chat-recorder-close').trigger('click')
      await vi.waitFor(() => expect(find(wrapper, 'chat-recorder').exists()).toBe(false))
      await find(wrapper, 'chat-record').trigger('click')
      await find(wrapper, 'recorder-words').setValue('It rose.')
      server.resetHandlers()
      await find(wrapper, 'recorder-save').trigger('click')
      await vi.waitFor(() => expect(rhizome.state.documents.at(-1).text).toBe('It rose.'))
    })

    it('says what it needs, and what went wrong', async () => {
      speech.Recognition.available.mockResolvedValueOnce('downloadable')
      speech.Recognition.install.mockResolvedValueOnce(false)
      const { wrapper } = await ready()
      await find(wrapper, 'chat-record').trigger('click')
      await vi.waitFor(() => expect(find(wrapper, 'recorder-hint').text()).toContain('speech pack'))
      await find(wrapper, 'recorder-install').trigger('click')
      await vi.waitFor(() => expect(find(wrapper, 'recorder-hint').text()).toContain("Use your keyboard's microphone"))
      expect(find(wrapper, 'recorder-problem').text()).toBe('The speech pack could not be downloaded.')
      await find(wrapper, 'chat-recorder-close').trigger('click')
      await vi.waitFor(() => expect(find(wrapper, 'chat-recorder').exists()).toBe(false))
    })

    it('is dictated with the keyboard where the browser cannot turn speech into text', async () => {
      vi.stubGlobal('SpeechRecognition', undefined)
      const { wrapper } = await ready()
      expect(find(wrapper, 'chat-record').attributes('aria-label')).toBe('Dictate thoughts')
      await find(wrapper, 'chat-record').trigger('click')
      await vi.waitFor(() => expect(find(wrapper, 'chat-recorder').attributes('aria-label')).toBe('Dictation'))
      expect(find(wrapper, 'recorder-save').attributes('disabled')).toBeDefined()
      await find(wrapper, 'recorder-words').setValue('The river rose.')
      await find(wrapper, 'recorder-save').trigger('click')
      await vi.waitFor(() => expect(rhizome.state.recordings).toHaveLength(1))
      expect(rhizome.state.documents.at(-1).text).toBe('The river rose.')
      await vi.waitFor(() => expect(find(wrapper, 'chat-recorder').exists()).toBe(false))
    })
  })
})
