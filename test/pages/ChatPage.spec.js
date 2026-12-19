import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, DOMWrapper, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import ChatPage from 'src/pages/ChatPage.vue'
import { useChatStore } from 'src/stores/chat.js'
import { LEAVE_MS, PRESS_MS } from 'src/composables/thought-peek.js'
import { iconPath } from '../helpers/icon.js'
import ICONS from 'src/icons.js'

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

// The command menu is teleported to the body; only it is looked for there.
const MENU = new Set(['chat-commands', 'chat-command', 'chat-command-none'])
const scope = (wrapper, name) => (MENU.has(name) ? new DOMWrapper(document.body) : wrapper)
const find = (wrapper, name) => scope(wrapper, name).find(`[data-test="${name}"]`)
const findAll = (wrapper, name) => scope(wrapper, name).findAll(`[data-test="${name}"]`)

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
      expect(message.find('.chat-page__text').text()).toBe('Is this still true?')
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
    chat.proposals = [{ ...chat.proposals[0], thought: 'The river may crest on Saturday.', verity: 0.9, speaker_edits: { thought: 'The river may crest on Saturday.', tier: 'private' } }]
    await flushPromises()
    expect(find(wrapper, 'proposal-input').element.value).toBe('The river may crest on Saturday.')
    // She rewords it: her words replace the edit; the Speaker's tier stays.
    const reworded = { thought: 'The river will crest this weekend.', verity: 0.9, speaker_edits: { tier: 'private' } }
    Object.assign(rhizome.state.proposals[0], reworded)
    chat.proposals = [{ ...chat.proposals[0], ...reworded }]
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
