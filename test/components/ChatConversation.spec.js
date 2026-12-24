import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { createChatStore } from 'src/stores/chat.js'
import { createDocumentsStore } from 'src/stores/chat-documents.js'
import { provideConversation } from 'src/composables/conversation.js'
import ChatConversation from 'src/components/ChatConversation.vue'

installQuasarPlugin()
beforeEach(() => {
  atNodeOrigin()
  vi.stubGlobal('WebSocket', undefined)
})
enableAutoUnmount(afterEach)
afterEach(async () => {
  vi.unstubAllGlobals()
  await resetApp()
})

const proposal = { id: 'p1', status: 'pending', payload: { thought: 'Alice slept well.', type: 'reflection', domain: 'health', tier: 'private', verity: 0.9, valence: 0.4 } }
const api = () => ({
  chatHistory: async () => ({ speaker_id: 'spk-alice', revision: 1, messages: [{ role: 'user', content: 'Slept well' }, { role: 'assistant', content: 'Noted.' }] }),
  chatRuns: async () => ({ features: [] }),
  stakeQueue: async () => ({ conversation_id: 'c', review: true, entries: [proposal] }),
  chatDocuments: async () => ({ documents: [] })
})

describe('a conversation with another agent', () => {
  it('names that agent, shows what it proposed, and offers only what it can do', async () => {
    rhizome.signIn('alice')
    await useSessionStore().init()
    const Page = defineComponent({
      setup () {
        provideConversation({
          chat: createChatStore('spec-nurse', { api, socketPath: '/ws/nurse/' })(),
          documents: createDocumentsStore('spec-nurse-documents', { api })(),
          name: ref('Nurse'),
          features: { commands: false, references: false }
        })
        return () => h(ChatConversation, { title: 'Your Nurse', placeKey: 'nurse' })
      }
    })
    const router = memoryRouter([{ path: '/', component: Page }])
    await router.push('/')
    const wrapper = mount(Page, { attachTo: document.body, global: { plugins: plugins(router) } })
    await flushPromises()
    await vi.waitFor(() => expect(wrapper.find('[data-test="proposal"]').exists()).toBe(true))

    expect(wrapper.text()).toContain('Your Nurse')
    expect(wrapper.find('textarea').attributes('placeholder')).toBe('Message Nurse')
    expect(wrapper.find('[data-test="proposal-heading"]').text()).toContain('Nurse')
    expect(wrapper.text()).not.toContain('Iris')
    for (const absent of ['chat-commands-open', 'chat-reference-open']) expect(wrapper.find(`[data-test="${absent}"]`).exists()).toBe(false)
    // A `/` is only text here.
    await wrapper.find('textarea').setValue('/')
    expect(wrapper.find('[data-test="chat-command"]').exists()).toBe(false)
  })
})
