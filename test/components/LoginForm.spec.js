import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { HttpResponse } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { KEYS, getKV } from 'src/persistence/index.js'
import { RhizomeError } from 'src/services/rhizome/errors.js'
import { useSessionStore } from 'src/stores/session.js'
import LoginForm from 'src/components/LoginForm.vue'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

function mountForm () {
  return mount(LoginForm, { global: { plugins: plugins() } })
}

/** Submits and waits for the attempt to finish, which clears the password field. */
async function submit (wrapper, name, password) {
  await wrapper.find('input[name="login_name"]').setValue(name)
  await wrapper.find('input[name="password"]').setValue(password)
  await wrapper.find('form').trigger('submit')
  await flushPromises()
  const field = wrapper.find('input[name="password"]').element
  if (field.value !== '') await vi.waitFor(() => expect(field.value).toBe(''))
  await flushPromises()
}

const button = (wrapper) => wrapper.find('button[type="submit"]')
const isDisabled = (wrapper) => button(wrapper).attributes('disabled') !== undefined

describe('LoginForm', () => {
  it('renders the fields and a labelled submit button', () => {
    const wrapper = mountForm()
    expect(wrapper.find('input[name="password"]').attributes('type')).toBe('password')
    expect(button(wrapper).text()).toBe('Log In')
    expect(button(wrapper).classes()).toEqual(expect.arrayContaining(['bg-primary', 'text-on-primary']))
    expect(wrapper.find('.text-negative').exists()).toBe(false)
  })

  it('logs in, emits success and clears the password', async () => {
    const wrapper = mountForm()
    await submit(wrapper, 'alice', 'correct horse battery')
    const [[payload]] = wrapper.emitted('success')
    expect(payload).toMatchObject({ authenticated: true, speaker: { display_name: 'Alice' } })
    expect(useSessionStore().status).toBe('authenticated')
    expect(wrapper.find('input[name="password"]').element.value).toBe('')
    expect(wrapper.find('input[name="login_name"]').element.value).toBe('alice')
  })

  it("shows Rhizome's error text on 401 and clears the password", async () => {
    const wrapper = mountForm()
    await submit(wrapper, 'alice', 'wrong')
    expect(wrapper.find('.text-negative').text()).toBe('invalid login name or password')
    expect(wrapper.emitted('success')).toBeUndefined()
    expect(wrapper.find('input[name="password"]').element.value).toBe('')
    expect(isDisabled(wrapper)).toBe(false)
  })

  it('clears the previous error when a new attempt starts', async () => {
    const wrapper = mountForm()
    await submit(wrapper, 'alice', 'wrong')
    await submit(wrapper, 'alice', 'correct horse battery')
    expect(wrapper.find('.text-negative').exists()).toBe(false)
  })

  it('is disabled while submitting', async () => {
    let release
    server.use(...rhizome({
      'POST /api/account/login': () => new Promise((resolve) => {
        release = () => resolve(HttpResponse.json({ error: 'invalid login name or password' }, { status: 401 }))
      })
    }))
    const seen = vi.fn()
    server.events.on('request:start', seen)
    const wrapper = mountForm()
    await wrapper.find('input[name="login_name"]').setValue('alice')
    await wrapper.find('input[name="password"]').setValue('x')
    await wrapper.find('form').trigger('submit')
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    expect(isDisabled(wrapper)).toBe(true)
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    release()
    await vi.waitFor(() => expect(isDisabled(wrapper)).toBe(false))
    expect(seen).toHaveBeenCalledTimes(1)
  })

  it('disables submit for 30 seconds on 429', async () => {
    server.use(...rhizome({
      'POST /api/account/login': () =>
        HttpResponse.json({ error: 'too many login attempts; try again later' }, { status: 429 })
    }))
    const wrapper = mountForm()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await submit(wrapper, 'alice', 'x')
    expect(wrapper.find('.text-negative').text()).toBe('too many login attempts; try again later')
    expect(isDisabled(wrapper)).toBe(true)
    const seen = vi.fn()
    server.events.on('request:start', seen)
    await wrapper.find('form').trigger('submit')
    await flushPromises()
    expect(seen).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(29_999)
    expect(isDisabled(wrapper)).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(isDisabled(wrapper)).toBe(false)
  })

  it('cancels the rate-limit timer when unmounted', async () => {
    server.use(...rhizome({
      'POST /api/account/login': () => HttpResponse.json({ error: 'slow down' }, { status: 429 })
    }))
    const wrapper = mountForm()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const setTimer = vi.spyOn(globalThis, 'setTimeout')
    const clearTimer = vi.spyOn(globalThis, 'clearTimeout')
    await submit(wrapper, 'alice', 'x')
    const index = setTimer.mock.calls.findIndex(([, delay]) => delay === 30_000)
    const id = setTimer.mock.results[index].value
    wrapper.unmount()
    expect(clearTimer).toHaveBeenCalledWith(id)
  })

  it.each(['origin', 'permission'])('emits access-needed on %s errors', async (kind) => {
    const session = useSessionStore()
    const err = new RhizomeError(kind, { message: 'Grant access' })
    vi.spyOn(session, 'login').mockRejectedValue(err)
    const wrapper = mountForm()
    await submit(wrapper, 'alice', 'x')
    expect(wrapper.emitted('access-needed')).toEqual([[err]])
    expect(wrapper.find('.text-negative').text()).toBe('Grant access')
  })

  it('does not emit access-needed for other errors', async () => {
    const wrapper = mountForm()
    await submit(wrapper, 'alice', 'wrong')
    expect(wrapper.emitted('access-needed')).toBeUndefined()
  })

  it('keeps the draft through an auth error, expiry and login (Review Focus 1)', async () => {
    const draft = { speakerId: 'spk-alice', nodeUrl: NODE, thought: 'Half-written claim', tier: 'local' }
    await getKV().set(KEYS.draft, draft)
    rhizome.signIn('alice')
    const session = useSessionStore()
    await session.init()
    rhizome.state.session = null
    await expect(session.refreshCsrf()).resolves.toBeNull()
    expect(session.status).toBe('anonymous')

    const wrapper = mountForm()
    await submit(wrapper, 'alice', 'wrong')
    expect(wrapper.find('.text-negative').text()).toBe('invalid login name or password')
    await submit(wrapper, 'alice', 'correct horse battery')
    expect(wrapper.emitted('success')).toHaveLength(1)
    expect(await getKV().get(KEYS.draft)).toEqual(draft)
  })
})
