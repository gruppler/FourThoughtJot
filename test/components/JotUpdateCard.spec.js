import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import JotUpdateCard, { POLL_MS, SILENT_MS } from 'src/components/JotUpdateCard.vue'
import { useRhizome } from 'src/services/rhizome/index.js'
import * as appUpdate from 'src/services/app-update.js'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
enableAutoUnmount(afterEach)
afterEach(resetApp)

const CURRENT = { version: '1.0.0', latest: 'v1.0.0', update_available: false, releases: [], blockers: [], can_apply: false, step: null, checked_at: '2026-12-21T00:00:00Z', check_error: null, last_result: null }
const READY = { ...CURRENT, latest: 'v1.1.0', update_available: true, can_apply: true, releases: [{ version: '1.1.0', date: '2026-12-20', changes: [{ type: 'added', description: 'A new thing.' }] }] }

async function mountCard (state) {
  rhizome.signIn('ada')
  await useSessionStore().init()
  rhizome.state.jotUpdate = state
  const wrapper = mount(JotUpdateCard, { attachTo: document.body, global: { plugins: plugins() } })
  await flushPromises()
  return wrapper
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const inBody = (name) => document.body.querySelector(`[data-test="${name}"]`)

async function start (wrapper) {
  await find(wrapper, 'jot-update-apply').trigger('click')
  await vi.waitFor(() => expect(inBody('jot-update-confirm')).not.toBeNull())
  expect(document.body.textContent).toContain('A new thing.')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  inBody('jot-update-confirm').click()
  await vi.waitFor(() => expect(rhizome.state.jotUpdateApplied).toEqual(['v1.1.0']))
  await flushPromises()
}

describe('JotUpdateCard', () => {
  it('stays away where another server serves the app', async () => {
    const wrapper = await mountCard(null)
    expect(find(wrapper, 'jot-software').exists()).toBe(false)
  })

  it('says it is up to date, and finds a release when asked', async () => {
    const wrapper = await mountCard(CURRENT)
    expect(find(wrapper, 'jot-update-version').text()).toBe('Version 1.0.0 · Up to date')
    expect(find(wrapper, 'jot-update-apply').exists()).toBe(false)
    rhizome.state.jotUpdate = READY
    await find(wrapper, 'jot-update-check').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'jot-update-version').text()).toBe('Version 1.0.0 · Version v1.1.0 is ready'))
  })

  it('claims nothing before a check, and shows why one failed', async () => {
    const wrapper = await mountCard({ ...CURRENT, latest: null, checked_at: null })
    expect(find(wrapper, 'jot-update-version').text()).toBe('Version 1.0.0')
    rhizome.state.jotUpdate = { ...CURRENT, check_error: 'Could not resolve host' }
    await find(wrapper, 'jot-update-check').trigger('click')
    await vi.waitFor(() => expect(find(wrapper, 'jot-update-message').text()).toBe('Could not resolve host'))
    expect(find(wrapper, 'jot-update-version').text()).toContain('Could not check for updates')
  })

  it('lists what blocks an update', async () => {
    const wrapper = await mountCard({ ...READY, can_apply: false, blockers: ["Jot's folder is on the branch dev, not main."] })
    expect(find(wrapper, 'jot-update-blockers').text()).toContain('on the branch dev')
    expect(find(wrapper, 'jot-update-apply').attributes('disabled')).toBeDefined()
  })

  it('asks with what is new, follows the update through a restart, then looks for the new app', async () => {
    const look = vi.spyOn(appUpdate, 'checkForUpdate').mockResolvedValue('found')
    const wrapper = await mountCard(READY)
    await start(wrapper)
    rhizome.state.jotUpdate = { ...READY, step: 'building' }
    await vi.advanceTimersByTimeAsync(POLL_MS)
    await vi.waitFor(() => expect(find(wrapper, 'jot-update-step').text()).toBe('Building the new version…'))
    // Restarting: something else answers, or nothing.
    rhizome.state.jotUpdate = null
    await vi.advanceTimersByTimeAsync(POLL_MS * 2)
    expect(find(wrapper, 'jot-update-step').exists()).toBe(true)
    rhizome.state.jotUpdate = { ...CURRENT, version: '1.1.0', last_result: { ok: true, target: 'v1.1.0', finished_at: 'now' } }
    await vi.advanceTimersByTimeAsync(POLL_MS)
    await vi.waitFor(() => expect(find(wrapper, 'jot-update-message').text()).toBe('Jot v1.1.0 is installed.'))
    expect(look).toHaveBeenCalled()
  })

  it('says why an update failed', async () => {
    const wrapper = await mountCard({ ...READY, last_result: { ok: true, finished_at: 'before' } })
    await start(wrapper)
    rhizome.state.jotUpdate = { ...READY, last_result: { ok: false, error: 'No space left', finished_at: 'now' } }
    await vi.advanceTimersByTimeAsync(POLL_MS)
    await vi.waitFor(() => expect(find(wrapper, 'jot-update-message').text()).toContain('No space left'))
    expect(find(wrapper, 'jot-update-step').exists()).toBe(false)
  })

  it('gives up on a server that does not come back', async () => {
    const wrapper = await mountCard(READY)
    await start(wrapper)
    rhizome.state.jotUpdate = null
    await vi.advanceTimersByTimeAsync(SILENT_MS + POLL_MS)
    await vi.waitFor(() => expect(find(wrapper, 'jot-update-message').text()).toContain('has not come back yet'))
  })

  it('shows a refusal, and the status it was judged by', async () => {
    const wrapper = await mountCard(READY)
    rhizome.state.jotUpdateApply = { status: 409, body: { error: 'Files have local changes.', status: { ...READY, can_apply: false, blockers: ['Files have local changes.'] } } }
    await start(wrapper)
    await vi.waitFor(() => expect(find(wrapper, 'jot-update-message').text()).toBe('Files have local changes.'))
    expect(find(wrapper, 'jot-update-blockers').exists()).toBe(true)
  })

  it('picks up an update already under way', async () => {
    const wrapper = await mountCard({ ...READY, step: 'testing' })
    expect(find(wrapper, 'jot-update-step').text()).toBe('Trying the new version…')
  })

  it('says when the server has to be restarted by hand', async () => {
    vi.spyOn(appUpdate, 'checkForUpdate').mockRejectedValue(new Error('no service worker'))
    const wrapper = await mountCard(READY)
    await start(wrapper)
    rhizome.state.jotUpdate = { ...CURRENT, version: '1.1.0', last_result: { ok: true, target: 'v1.1.0', restart_needed: true, finished_at: 'now' } }
    await vi.advanceTimersByTimeAsync(POLL_MS)
    await vi.waitFor(() => expect(find(wrapper, 'jot-update-message').text()).toContain("Restart Jot's server"))
  })

  it('says when an update failed without a reason, or stopped without a result', async () => {
    const wrapper = await mountCard(READY)
    await start(wrapper)
    rhizome.state.jotUpdate = { ...READY, last_result: { ok: false, finished_at: 'now' } }
    await vi.advanceTimersByTimeAsync(POLL_MS)
    await vi.waitFor(() => expect(find(wrapper, 'jot-update-message').text()).toContain('no reason given'))
    vi.useRealTimers()
    rhizome.state.jotUpdateApplied = []
    await start(wrapper)
    await vi.advanceTimersByTimeAsync(POLL_MS)
    await vi.waitFor(() => expect(find(wrapper, 'jot-update-message').text()).toContain('stopped before it finished'))
  })

  it('says when a check or an update cannot be asked for', async () => {
    const wrapper = await mountCard(READY)
    const check = vi.spyOn(useRhizome(), 'checkJotUpdate').mockRejectedValueOnce(new Error('The node is down')).mockRejectedValueOnce(null)
    const message = () => find(wrapper, 'jot-update-message').text()
    await find(wrapper, 'jot-update-check').trigger('click')
    await vi.waitFor(() => expect(message()).toBe('The node is down'))
    await find(wrapper, 'jot-update-check').trigger('click')
    await vi.waitFor(() => expect(message()).toBe('Could not check for updates'))
    expect(check).toHaveBeenCalledTimes(2)
    vi.spyOn(useRhizome(), 'applyJotUpdate').mockRejectedValue(null)
    await wrapper.vm.apply()
    expect(message()).toBe('Could not start the update')
  })

  it('stops following once the page is left', async () => {
    const wrapper = await mountCard(READY)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    let answer
    const status = vi.spyOn(useRhizome(), 'jotUpdateStatus').mockImplementation(() => new Promise((resolve) => { answer = resolve }))
    await wrapper.vm.apply()
    await vi.advanceTimersByTimeAsync(POLL_MS)
    wrapper.unmount()
    answer(READY)
    await vi.advanceTimersByTimeAsync(POLL_MS * 3)
    expect(status).toHaveBeenCalledTimes(1)
  })

  it('does not start following when left before the update was accepted', async () => {
    const wrapper = await mountCard(READY)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const status = vi.spyOn(useRhizome(), 'jotUpdateStatus')
    const applying = wrapper.vm.apply()
    wrapper.unmount()
    await applying
    await vi.advanceTimersByTimeAsync(POLL_MS * 3)
    expect(status).not.toHaveBeenCalled()
  })
})
