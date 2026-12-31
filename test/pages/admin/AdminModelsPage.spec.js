import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { http, HttpResponse } from 'msw'
import { rhizome } from '../../msw/handlers.js'
import { server } from '../../msw/server.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import AdminModelsPage from 'src/pages/admin/AdminModelsPage.vue'
import { SIGNIN_POLL_MS } from 'src/components/ModelSettings.vue'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  resetApp()
})

async function mountAdmin () {
  rhizome.signIn('ada')
  await useSessionStore().init()
  const router = memoryRouter([
    { path: '/admin/models', component: AdminModelsPage },
    { path: '/admin/people', component: { render: () => null } }
  ])
  await router.push('/admin/models')
  const wrapper = mount({ render: () => h(RouterView) }, { attachTo: document.body, global: { plugins: plugins(router) } })
  await flushPromises()
  return { router, wrapper }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
/** The Quasar component of kind `kind` holding `data-test="name"` (QSelect puts it on its input). */
const component = (wrapper, kind, name) => wrapper.findAllComponents({ name: kind }).find((c) => c.find(`[data-test="${name}"]`).exists())
const select = (wrapper, name) => component(wrapper, 'QSelect', name)
const radio = (wrapper, name) => find(wrapper, name).findComponent({ name: 'QRadio' })
const saveButton = (wrapper) => component(wrapper, 'QBtn', 'admin-models-save')

async function chooseMode (wrapper, mode) {
  radio(wrapper, `admin-models-mode-${mode}`).vm.$emit('update:modelValue', mode)
  await flushPromises()
}

async function save (wrapper) {
  await find(wrapper, 'admin-models-save').trigger('click')
  await flushPromises()
}

/** Signs a ChatGPT account in, as a finished device sign-in leaves it. */
function connected (id = 'conn-9') {
  rhizome.state.inference.connections[id] = { pending: false, connected: true, label: `ChatGPT · ${id}`, message: 'Connected' }
}

describe('AdminModelsPage', () => {
  it('shows the saved mode and models, with nothing to save', async () => {
    const { wrapper } = await mountAdmin()
    expect(radio(wrapper, 'admin-models-mode-local').props('modelValue')).toBe('local')
    expect(select(wrapper, 'admin-models-chat').props('modelValue')).toBe('qwen3:8b')
    expect(select(wrapper, 'admin-models-helper').props('modelValue')).toBe('qwen3:1.7b')
    expect(saveButton(wrapper).props('disable')).toBe(true)
    expect(find(wrapper, 'admin-models-subscription').exists()).toBe(false)
  })

  it('opens a choice before the models have come, and fills it when they do', async () => {
    let answer
    const wait = new Promise((resolve) => { answer = resolve })
    server.use(http.get('*/api/inference/models', async () => {
      await wait
      return HttpResponse.json({ models: [{ id: 'qwen3:8b', name: 'Qwen 3', tools: true }, { id: 'qwen3:1.7b', name: 'Qwen 3 small', tools: true }] })
    }))
    const { wrapper } = await mountAdmin()
    const listed = () => document.querySelector('.q-menu')?.textContent ?? ''
    await find(wrapper, 'admin-models-chat').trigger('click')
    await vi.waitFor(() => expect(listed()).toContain('Loading models…'))
    answer()
    await vi.waitFor(() => expect(listed()).toContain('Qwen 3 small'))
    expect(listed()).not.toContain('Loading models…')
  })

  it('keeps a model that cannot use tools out of the chat choice', async () => {
    const { wrapper } = await mountAdmin()
    const chat = select(wrapper, 'admin-models-chat').props('options')
    expect(chat.find((o) => o.value === 'gemma3:4b')).toMatchObject({ disable: true, label: "gemma3:4b (can't use tools)" })
    expect(select(wrapper, 'admin-models-helper').props('options').find((o) => o.value === 'gemma3:4b')).toEqual({ label: 'gemma3:4b', value: 'gemma3:4b' })
  })

  it('names the people a mode leaves without Iris, with a way to People', async () => {
    const { wrapper, router } = await mountAdmin()
    expect(find(wrapper, 'admin-models-excluded').text()).toContain("Reader can't use this mode")
    await chooseMode(wrapper, 'subscription')
    expect(find(wrapper, 'admin-models-excluded').text()).toContain('Alice and Reader')
    await chooseMode(wrapper, 'api')
    expect(find(wrapper, 'admin-models-excluded').text()).toContain("Reader can't")
    await find(wrapper, 'admin-models-people').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/admin/people')
  })

  it('leaves out suspended accounts and says nothing when everyone can use the mode', async () => {
    rhizome.state.accounts.find((a) => a.account.login_name === 'reader').account.status = 'suspended'
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-models-excluded').exists()).toBe(false)
  })

  it('saves a new mode with its first model that can chat', async () => {
    const { wrapper } = await mountAdmin()
    await chooseMode(wrapper, 'api')
    expect(find(wrapper, 'admin-models-keys').text()).toContain('OPENAI_API_KEY')
    expect(select(wrapper, 'admin-models-chat').props('modelValue')).toBe('claude-sonnet-4-5')
    select(wrapper, 'admin-models-helper').vm.$emit('update:modelValue', 'gpt-5')
    await flushPromises()
    expect(saveButton(wrapper).props('disable')).toBe(false)
    await save(wrapper)
    expect(rhizome.state.inference).toMatchObject({
      mode: 'api', revision: 3, selected_profile: 'api', profiles: { api: { model: 'claude-sonnet-4-5', helper_model: 'gpt-5' } }
    })
    expect(find(wrapper, 'admin-status').text()).toBe('Saved')
    expect(saveButton(wrapper).props('disable')).toBe(true)
  })

  it('shows what changed elsewhere when its copy is stale', async () => {
    const { wrapper } = await mountAdmin()
    select(wrapper, 'admin-models-chat').vm.$emit('update:modelValue', 'qwen3:1.7b')
    await flushPromises()
    Object.assign(rhizome.state.inference, { revision: 5, profiles: { local: { model: 'qwen3:1.7b', helper_model: 'qwen3:1.7b' } } })
    await save(wrapper)
    expect(find(wrapper, 'admin-status').text()).toContain('changed elsewhere')
    expect(select(wrapper, 'admin-models-chat').props('modelValue')).toBe('qwen3:1.7b')
    expect(select(wrapper, 'admin-models-helper').props('modelValue')).toBe('qwen3:1.7b')
    expect(rhizome.state.inference.revision).toBe(5)
  })

  it("says why a save failed and keeps the admin's choice", async () => {
    server.use(http.put('*/api/inference/settings', () => HttpResponse.json({ error: 'Choose available models for this connection' }, { status: 400 })))
    const { wrapper } = await mountAdmin()
    select(wrapper, 'admin-models-chat').vm.$emit('update:modelValue', 'qwen3:1.7b')
    await flushPromises()
    await save(wrapper)
    expect(find(wrapper, 'admin-status').text()).toContain('Choose available models')
    expect(select(wrapper, 'admin-models-chat').props('modelValue')).toBe('qwen3:1.7b')
  })

  it('connects ChatGPT with a code, then offers its models', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const { wrapper } = await mountAdmin()
    await chooseMode(wrapper, 'subscription')
    expect(find(wrapper, 'admin-models-no-connection').exists()).toBe(true)
    expect(find(wrapper, 'admin-models-connect-browser').exists()).toBe(false)
    expect(saveButton(wrapper).props('disable')).toBe(true)

    await find(wrapper, 'admin-models-connect').trigger('click')
    await flushPromises()
    expect(find(wrapper, 'admin-models-code').text()).toContain('ABCD-1234')
    expect(find(wrapper, 'admin-models-code-link').attributes('href')).toBe('https://auth.openai.com/codex/device')
    expect(find(wrapper, 'admin-models-connection-state').text()).toBe('Waiting for sign-in')

    await vi.advanceTimersByTimeAsync(SIGNIN_POLL_MS)
    await flushPromises()
    expect(find(wrapper, 'admin-models-code').exists()).toBe(false)
    expect(find(wrapper, 'admin-models-connection-state').text()).toBe('Connected')
    expect(select(wrapper, 'admin-models-chat').props('modelValue')).toBe('gpt-5.1')

    await save(wrapper)
    expect(rhizome.state.inference).toMatchObject({
      mode: 'subscription',
      selected_profile: 'subscription:chatgpt',
      profiles: { 'subscription:chatgpt': { provider: 'chatgpt', connection: 'conn-1', model: 'gpt-5.1', helper_model: 'gpt-5.1' } }
    })
  })

  it('stops asking once no sign-in waits', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const { wrapper } = await mountAdmin()
    await chooseMode(wrapper, 'subscription')
    await find(wrapper, 'admin-models-connect').trigger('click')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(SIGNIN_POLL_MS)
    await flushPromises()
    const reads = vi.fn()
    server.events.on('request:start', ({ request }) => { if (request.url.endsWith('/api/inference/settings')) reads() })
    await vi.advanceTimersByTimeAsync(SIGNIN_POLL_MS * 3)
    expect(reads).not.toHaveBeenCalled()
    server.events.removeAllListeners()
  })

  it('offers browser sign-in on the node itself, opening OpenAI in a window of its own', async () => {
    rhizome.state.inference.browser_signin_available = true
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const { wrapper } = await mountAdmin()
    await chooseMode(wrapper, 'subscription')
    await find(wrapper, 'admin-models-connect-browser').trigger('click')
    await flushPromises()
    expect(open).toHaveBeenCalledWith('https://auth.openai.com/authorize?x=1', '_blank', 'noopener,noreferrer')
  })

  it('says why ChatGPT could not be connected', async () => {
    server.use(http.post('*/api/inference/connect', () => HttpResponse.json({ error: 'ChatGPT device sign-in is unavailable' }, { status: 400 })))
    const { wrapper } = await mountAdmin()
    await chooseMode(wrapper, 'subscription')
    await find(wrapper, 'admin-models-connect').trigger('click')
    await flushPromises()
    expect(find(wrapper, 'admin-status').text()).toContain('device sign-in is unavailable')
  })

  it('shows a saved subscription and disconnects it', async () => {
    connected()
    Object.assign(rhizome.state.inference, {
      mode: 'subscription',
      selected_profile: 'subscription:chatgpt',
      profiles: { 'subscription:chatgpt': { provider: 'chatgpt', connection: 'conn-9', model: 'gpt-5.1-mini', helper_model: 'gpt-5.1-mini' } }
    })
    const { wrapper } = await mountAdmin()
    expect(radio(wrapper, 'admin-models-connection').props('modelValue')).toBe('conn-9')
    expect(select(wrapper, 'admin-models-chat').props('modelValue')).toBe('gpt-5.1-mini')

    await find(wrapper, 'admin-models-disconnect').trigger('click')
    await flushPromises()
    expect(rhizome.state.inference.connections['conn-9'].connected).toBe(false)
    expect(find(wrapper, 'admin-status').text()).toBe('Disconnected')
    expect(find(wrapper, 'admin-models-connection-state').text()).toBe('Disconnected')
    expect(radio(wrapper, 'admin-models-connection').props('disable')).toBe(true)
    expect(saveButton(wrapper).props('disable')).toBe(true)
  })

  it('starts with no mode on a node that never chose one', async () => {
    Object.assign(rhizome.state.inference, { revision: 0, mode: 'legacy', profiles: {}, selected_profile: undefined })
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-models-unset').exists()).toBe(true)
    expect(find(wrapper, 'admin-models-models').exists()).toBe(false)
    expect(saveButton(wrapper).props('disable')).toBe(true)
    await chooseMode(wrapper, 'local')
    expect(select(wrapper, 'admin-models-chat').props('modelValue')).toBe('qwen3:8b')
    await save(wrapper)
    expect(rhizome.state.inference).toMatchObject({ mode: 'local', revision: 1 })
  })

  it("says when the mode's models could not be read", async () => {
    server.use(http.get('*/api/inference/models', () => HttpResponse.json({ error: 'Ollama is not running' }, { status: 400 })))
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-models-models-error').text()).toContain('Ollama is not running')
    expect(saveButton(wrapper).props('disable')).toBe(true)
  })

  it('says so on a node without model settings', async () => {
    rhizome.state.inference = null
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-models-none').exists()).toBe(true)
    expect(find(wrapper, 'admin-models-mode').exists()).toBe(false)
  })

  it('says why the settings could not be read', async () => {
    server.use(http.get('*/api/inference/settings', () => HttpResponse.json({ error: 'Node administrator is unavailable' }, { status: 403 })))
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-error').text()).toContain('Node administrator is unavailable')
  })

  it('says the settings could not be read when the failure gives no reason', async () => {
    vi.spyOn(useRhizome(), 'inferenceSettings').mockRejectedValue(new Error(''))
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-error').text()).toBe('Model settings could not be read.')
  })

  it("says the mode's models could not be read when the failure gives no reason", async () => {
    vi.spyOn(useRhizome(), 'inferenceModels').mockRejectedValue(new Error(''))
    const { wrapper } = await mountAdmin()
    expect(find(wrapper, 'admin-models-models-error').text()).toBe('Models could not be read.')
  })

  it('offers no models when the node sends no list, or none that can chat', async () => {
    server.use(http.get('*/api/inference/models', () => HttpResponse.json({})))
    const { wrapper } = await mountAdmin()
    expect(select(wrapper, 'admin-models-chat').props('options')).toEqual([])
    expect(select(wrapper, 'admin-models-chat').props('modelValue')).toBe(null)
    expect(saveButton(wrapper).props('disable')).toBe(true)
    wrapper.unmount()
    rhizome.state.inference.catalogs.local = [{ id: 'gemma3:4b', tools: false }]
    server.resetHandlers()
    const again = await mountAdmin()
    expect(select(again.wrapper, 'admin-models-chat').props('modelValue')).toBe(null)
    expect(saveButton(again.wrapper).props('disable')).toBe(true)
  })

  it('names a model by its id when the node gives it no name', async () => {
    rhizome.state.inference.catalogs.local = [{ id: 'qwen3:8b', tools: true }, { id: 'qwen3:1.7b', tools: true }, { id: 'gemma3:4b', tools: false }]
    const { wrapper } = await mountAdmin()
    expect(select(wrapper, 'admin-models-chat').props('options').map((o) => o.label)).toEqual(['qwen3:8b', 'qwen3:1.7b', "gemma3:4b (can't use tools)"])
    expect(select(wrapper, 'admin-models-helper').props('options').map((o) => o.label)).toEqual(['qwen3:8b', 'qwen3:1.7b', 'gemma3:4b'])
  })

  it('takes changing a model and changing it back as no change', async () => {
    const { wrapper } = await mountAdmin()
    select(wrapper, 'admin-models-helper').vm.$emit('update:modelValue', 'qwen3:8b')
    await flushPromises()
    expect(saveButton(wrapper).props('disable')).toBe(false)
    select(wrapper, 'admin-models-helper').vm.$emit('update:modelValue', 'qwen3:1.7b')
    await flushPromises()
    expect(saveButton(wrapper).props('disable')).toBe(true)
  })

  it('names no one when the node lists no accounts, or cannot be asked', async () => {
    server.use(http.get('*/api/admin/speakers', () => HttpResponse.json({})))
    const { wrapper } = await mountAdmin()
    await flushPromises()
    expect(find(wrapper, 'admin-models-excluded').exists()).toBe(false)
    wrapper.unmount()
    server.use(http.get('*/api/admin/speakers', () => HttpResponse.json({ error: 'database is locked' }, { status: 500 })))
    const again = await mountAdmin()
    await flushPromises()
    expect(find(again.wrapper, 'admin-models-excluded').exists()).toBe(false)
    expect(find(again.wrapper, 'admin-error').exists()).toBe(false)
  })

  it('counts an account with no standing as active, and names it by its login when it has no display name', async () => {
    server.use(http.get('*/api/admin/speakers', () => HttpResponse.json({
      accounts: [
        { authority: 'member', account: { login_name: 'grace' }, access: {} },
        { authority: 'member', access: {} }
      ]
    })))
    const { wrapper } = await mountAdmin()
    await flushPromises()
    expect(find(wrapper, 'admin-models-excluded').text()).toContain('grace and ')
    expect(find(wrapper, 'admin-models-excluded').text()).toContain("can't use this mode")
  })

  it('names no one for a mode this page does not know', async () => {
    Object.assign(rhizome.state.inference, { mode: 'cluster', selected_profile: 'cluster', profiles: { cluster: { model: 'big' } } })
    const { wrapper } = await mountAdmin()
    await flushPromises()
    expect(find(wrapper, 'admin-models-excluded').exists()).toBe(false)
    expect(find(wrapper, 'admin-models-models-error').text()).toBe('Unknown inference mode')
  })

  it('says the settings could not be saved when the failure gives no reason', async () => {
    vi.spyOn(useRhizome(), 'saveInferenceSettings').mockRejectedValue(new Error(''))
    const { wrapper } = await mountAdmin()
    select(wrapper, 'admin-models-chat').vm.$emit('update:modelValue', 'qwen3:1.7b')
    await flushPromises()
    await save(wrapper)
    expect(find(wrapper, 'admin-status').text()).toBe('The model settings could not be saved.')
  })

  describe('ChatGPT connections', () => {
    function subscription (connection) {
      Object.assign(rhizome.state.inference, {
        mode: 'subscription',
        selected_profile: 'subscription:chatgpt',
        profiles: { 'subscription:chatgpt': { provider: 'chatgpt', ...(connection ? { connection } : {}), model: 'gpt-5.1', helper_model: 'gpt-5.1' } }
      })
    }
    const connectionRow = (wrapper, label) => wrapper.findAll('[data-test="admin-models-connection"]').find((row) => row.text().includes(label))

    it('picks the first connected account when the saved profile names none', async () => {
      rhizome.state.inference.connections['conn-7'] = { pending: false, connected: false, label: 'ChatGPT · conn-7' }
      connected('conn-9')
      subscription(null)
      const { wrapper } = await mountAdmin()
      expect(radio(wrapper, 'admin-models-connection').props('modelValue')).toBe('conn-9')
      // An account that is not connected and gives no reason says so plainly.
      expect(connectionRow(wrapper, 'conn-7').find('[data-test="admin-models-connection-state"]').text()).toBe('Not connected')
    })

    it('switches to another connected account and saves it', async () => {
      connected('conn-8')
      connected('conn-9')
      subscription('conn-8')
      const { wrapper } = await mountAdmin()
      expect(saveButton(wrapper).props('disable')).toBe(true)
      connectionRow(wrapper, 'conn-9').findComponent({ name: 'QRadio' }).vm.$emit('update:modelValue', 'conn-9')
      await flushPromises()
      expect(saveButton(wrapper).props('disable')).toBe(false)
      await save(wrapper)
      expect(rhizome.state.inference.profiles['subscription:chatgpt']).toMatchObject({ connection: 'conn-9', model: 'gpt-5.1' })
    })

    it('keeps the chosen account when another is disconnected, and says Disconnected when the node gives no word', async () => {
      connected('conn-8')
      connected('conn-9')
      subscription('conn-9')
      server.use(http.post('*/api/inference/disconnect', async ({ request }) => {
        const { connection } = await request.json()
        Object.assign(rhizome.state.inference.connections[connection], { connected: false, message: 'Signed out' })
        return HttpResponse.json({ ok: true })
      }))
      const { wrapper } = await mountAdmin()
      await connectionRow(wrapper, 'conn-8').find('[data-test="admin-models-disconnect"]').trigger('click')
      await flushPromises()
      expect(find(wrapper, 'admin-status').text()).toBe('Disconnected')
      expect(connectionRow(wrapper, 'conn-8').find('[data-test="admin-models-connection-state"]').text()).toBe('Signed out')
      expect(connectionRow(wrapper, 'conn-9').findComponent({ name: 'QRadio' }).props('modelValue')).toBe('conn-9')
    })

    it('says why an account could not be disconnected, and keeps it', async () => {
      connected('conn-9')
      subscription('conn-9')
      server.use(http.post('*/api/inference/disconnect', () => HttpResponse.json({ error: 'OpenAI is unavailable' }, { status: 502 })))
      const reads = vi.spyOn(useRhizome(), 'inferenceSettings')
      const { wrapper } = await mountAdmin()
      await find(wrapper, 'admin-models-disconnect').trigger('click')
      await flushPromises()
      expect(find(wrapper, 'admin-status').text()).toBe('OpenAI is unavailable')
      expect(reads).toHaveBeenCalledTimes(1)
      expect(find(wrapper, 'admin-models-connection-state').text()).toBe('Connected')
    })

    it('does not let an older read put back its settings over a newer one', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      connected('conn-9')
      subscription('conn-9')
      rhizome.state.inference.connections['conn-8'] = { pending: true, connected: false, checks: 99, label: 'ChatGPT · conn-8', message: 'Waiting for sign-in' }
      const { wrapper } = await mountAdmin()
      let older
      vi.spyOn(useRhizome(), 'inferenceSettings').mockReturnValueOnce(new Promise((resolve) => { older = resolve }))
      await vi.advanceTimersByTimeAsync(SIGNIN_POLL_MS)
      await vi.advanceTimersByTimeAsync(SIGNIN_POLL_MS)
      await flushPromises()
      older({ revision: 1, mode: 'api', profiles: { api: { model: 'gpt-5' } }, selected_profile: 'api', providers: [] })
      await flushPromises()
      expect(radio(wrapper, 'admin-models-mode-subscription').props('modelValue')).toBe('subscription')
      expect(find(wrapper, 'admin-models-subscription').exists()).toBe(true)
    })

    it('does not show the failure of a read a newer one replaced', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
      connected('conn-9')
      subscription('conn-9')
      rhizome.state.inference.connections['conn-8'] = { pending: true, connected: false, checks: 99, label: 'ChatGPT · conn-8', message: 'Waiting for sign-in' }
      const { wrapper } = await mountAdmin()
      let fail
      vi.spyOn(useRhizome(), 'inferenceSettings').mockReturnValueOnce(new Promise((resolve, reject) => { fail = reject }))
      await vi.advanceTimersByTimeAsync(SIGNIN_POLL_MS)
      await vi.advanceTimersByTimeAsync(SIGNIN_POLL_MS)
      await flushPromises()
      fail(new Error('Node administrator is unavailable'))
      await flushPromises()
      expect(find(wrapper, 'admin-error').exists()).toBe(false)
      expect(find(wrapper, 'admin-models-subscription').exists()).toBe(true)
    })
  })

  describe('API keys', () => {
    const KEY = 'sk-fictional-wxyz'
    const row = (wrapper, provider) => find(wrapper, `admin-key-${provider}`)
    const state = (wrapper, provider) => row(wrapper, provider).find('[data-test="admin-key-state"]').text()
    const press = async (within, name) => { await within.find(`[data-test="${name}"]`).trigger('click'); await flushPromises() }

    async function open () {
      rhizome.state.inference.apiKeys = [{ provider: 'openai', label: 'OpenAI' }, { provider: 'anthropic', label: 'Anthropic', environment: 'sk-env-abcd' }]
      const { wrapper } = await mountAdmin()
      await chooseMode(wrapper, 'api')
      return wrapper
    }
    async function enter (wrapper, key = KEY) {
      await press(row(wrapper, 'openai'), 'admin-key-edit')
      const input = component(wrapper, 'QInput', 'admin-key-input')
      expect(input.props('type')).toBe('password')
      input.vm.$emit('update:modelValue', key)
      await flushPromises()
      await wrapper.find('form').trigger('submit')
      await flushPromises()
    }

    it('says where each key comes from, and only for the paid API', async () => {
      const wrapper = await open()
      expect(state(wrapper, 'openai')).toBe('No key')
      expect(state(wrapper, 'anthropic')).toBe("From the server's environment, ends in abcd")
      expect(row(wrapper, 'anthropic').find('[data-test="admin-key-remove"]').exists()).toBe(false)
      expect(find(wrapper, 'admin-models-keys').exists()).toBe(false)
      await chooseMode(wrapper, 'local')
      expect(find(wrapper, 'admin-keys').exists()).toBe(false)
    })

    it('saves a key, forgets what was typed, and reads the models again', async () => {
      const wrapper = await open()
      rhizome.state.inference.catalogs.api.push({ id: 'gpt-9', name: 'GPT-9', tools: true })
      await enter(wrapper, `  ${KEY} `)
      expect(rhizome.state.inference.apiKeys[0].saved).toBe(KEY)
      expect(state(wrapper, 'openai')).toBe('Saved, ends in wxyz')
      expect(find(wrapper, 'admin-keys').text()).toContain('OpenAI accepted the key.')
      expect(find(wrapper, 'admin-key-input').exists()).toBe(false)
      expect(select(wrapper, 'admin-models-chat').props('options').map((o) => o.value)).toContain('gpt-9')
      // The mode being chosen, not saved yet, stays.
      expect(radio(wrapper, 'admin-models-mode-api').props('modelValue')).toBe('api')
      await press(row(wrapper, 'openai'), 'admin-key-edit')
      expect(component(wrapper, 'QInput', 'admin-key-input').props('modelValue')).toBe('')
    })

    it('keeps the form open with the reason when the provider refuses the key', async () => {
      const wrapper = await open()
      rhizome.state.inference.keyAnswer = 'refused'
      await enter(wrapper)
      expect(find(wrapper, 'admin-keys').text()).toContain('OpenAI does not accept this key. It was not saved.')
      expect(component(wrapper, 'QInput', 'admin-key-input').props('modelValue')).toBe(KEY)
      expect(state(wrapper, 'openai')).toBe('No key')
    })

    it('says when a saved key could not be checked', async () => {
      const wrapper = await open()
      rhizome.state.inference.keyAnswer = 'unknown'
      await enter(wrapper)
      expect(find(wrapper, 'admin-keys').text()).toContain('could not be asked whether the key works')
      expect(state(wrapper, 'openai')).toBe('Saved, ends in wxyz')
    })

    it('removes a saved key once confirmed', async () => {
      const wrapper = await open()
      await enter(wrapper)
      await press(row(wrapper, 'openai'), 'admin-key-remove')
      expect(rhizome.state.inference.apiKeys[0].saved).toBe(KEY)
      document.querySelector('[data-test="admin-key-remove-yes"]').click()
      await flushPromises()
      expect(rhizome.state.inference.apiKeys[0].saved).toBeUndefined()
      expect(state(wrapper, 'openai')).toBe('No key')
    })

    it('warns before a key is typed over an unencrypted connection', async () => {
      const wrapper = await open()
      await press(row(wrapper, 'openai'), 'admin-key-edit')
      expect(find(wrapper, 'admin-key-insecure').exists()).toBe(true)
      for (const url of ['https://node.example', 'http://localhost:4444']) {
        useSessionStore().nodeUrl = url
        await flushPromises()
        expect(find(wrapper, 'admin-key-insecure').exists(), url).toBe(false)
      }
    })

    it('says where keys go on a node that takes them only from its environment', async () => {
      const { wrapper } = await mountAdmin()
      await chooseMode(wrapper, 'api')
      expect(find(wrapper, 'admin-keys').exists()).toBe(false)
      expect(find(wrapper, 'admin-models-keys').text()).toContain('OPENAI_API_KEY')
    })
  })
})
