import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { HttpResponse } from 'msw'
import { QDialog, QInput } from 'quasar'
import { server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, plugins } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import SpeakerGroupDialog from 'src/components/SpeakerGroupDialog.vue'

installQuasarPlugin()

beforeEach(async () => {
  atNodeOrigin()
  rhizome.signIn('alice')
  await useSessionStore().init()
})

const inBody = (name) => document.body.querySelector(`[data-test="${name}"]`)
const all = (name) => [...document.body.querySelectorAll(`[data-test="${name}"]`)]

async function open (props = {}) {
  const wrapper = mount(SpeakerGroupDialog, { props: { modelValue: true, ...props }, attachTo: document.body, global: { plugins: plugins() } })
  wrapper.findComponent(QDialog).vm.$emit('show')
  await vi.waitFor(() => expect(all('group-speaker').length).toBeGreaterThan(0))
  return wrapper
}

function check (label) {
  all('group-speaker').find((el) => el.textContent.includes(label)).click()
}

describe('SpeakerGroupDialog', () => {
  it('saves a new group with the speakers checked', async () => {
    const wrapper = await open()
    expect(inBody('speaker-group').textContent).toContain('Custom speaker group')
    const name = inBody('group-name')
    name.value = 'Readers'
    name.dispatchEvent(new Event('input'))
    check('@reader')
    await flushPromises()
    inBody('group-save').click()
    await vi.waitFor(() => expect(wrapper.emitted('saved')).toBeTruthy())
    expect(wrapper.emitted('saved')[0][0]).toMatchObject({ name: 'Readers', speakers: ['speaker:rhizome:home:spk-reader'] })
    expect(rhizome.state.speakerGroups.alice).toHaveLength(1)
    wrapper.unmount()
  })

  it('asks for a name and a speaker', async () => {
    const wrapper = await open()
    inBody('group-save').click()
    await vi.waitFor(() => expect(inBody('group-message').textContent).toBe('Enter a name and select at least one speaker.'))
    wrapper.unmount()
  })

  it('refuses a name another group has', async () => {
    rhizome.state.speakerGroups.alice = [{ id: 'group:a', name: 'Readers', speakers: ['speaker:rhizome:home:spk-reader'] }]
    const wrapper = await open()
    const name = inBody('group-name')
    name.value = ' readers '
    name.dispatchEvent(new Event('input'))
    check('@alice')
    await flushPromises()
    inBody('group-save').click()
    await vi.waitFor(() => expect(inBody('group-message').textContent).toBe('A group already has that name.'))
    wrapper.unmount()
  })

  it('edits a group in place, and deletes it', async () => {
    const group = { id: 'group:a', name: 'Readers', speakers: ['speaker:rhizome:home:spk-reader'] }
    rhizome.state.speakerGroups.alice = [group]
    const wrapper = await open({ group })
    expect(inBody('speaker-group').textContent).toContain('Edit speaker group')
    expect(inBody('group-name').value).toBe('Readers')
    inBody('group-delete').click()
    await vi.waitFor(() => expect(wrapper.emitted('deleted')).toEqual([['group:a']]))
    expect(rhizome.state.speakerGroups.alice).toEqual([])
    wrapper.unmount()
  })

  it('narrows the speakers to a filter, saying when none match, and shows all once cleared', async () => {
    const wrapper = await open()
    const count = all('group-speaker').length
    const filter = inBody('group-filter')
    filter.value = '  READ '
    filter.dispatchEvent(new Event('input'))
    await flushPromises()
    expect(all('group-speaker').map((el) => el.textContent.trim())).toEqual([expect.stringContaining('@reader')])
    filter.value = 'nobody by that name'
    filter.dispatchEvent(new Event('input'))
    await flushPromises()
    expect(all('group-speaker')).toHaveLength(0)
    expect(inBody('speaker-group').textContent).toContain('No speakers')
    // Its clear button empties it to null.
    wrapper.findAllComponents(QInput).find((c) => c.vm.$attrs['data-test'] === 'group-filter').vm.$emit('update:modelValue', null)
    await flushPromises()
    expect(all('group-speaker')).toHaveLength(count)
    expect(inBody('speaker-group').textContent).not.toContain('No speakers')
    wrapper.unmount()
  })

  it('unchecks a speaker checked again, and clears every selection at once', async () => {
    const group = { id: 'group:a', name: 'Readers', speakers: ['speaker:rhizome:home:spk-reader'] }
    rhizome.state.speakerGroups.alice = [group]
    const wrapper = await open({ group })
    const checked = () => all('group-speaker').filter((el) => el.querySelector('.q-checkbox[aria-checked="true"]')).map((el) => el.textContent.trim())
    expect(checked()).toEqual([expect.stringContaining('@reader')])
    check('@reader')
    await flushPromises()
    expect(checked()).toEqual([])
    check('@alice')
    check('@reader')
    await flushPromises()
    expect(checked()).toHaveLength(2)
    inBody('group-clear').click()
    await flushPromises()
    expect(checked()).toEqual([])
    expect(inBody('group-clear').hasAttribute('disabled')).toBe(true)
    wrapper.unmount()
  })

  it('says why the groups could not be loaded', async () => {
    server.use(...rhizome({ 'GET /api/account/speaker-groups': () => HttpResponse.json({ error: 'groups unavailable' }, { status: 500 }) }))
    const wrapper = mount(SpeakerGroupDialog, { props: { modelValue: true }, attachTo: document.body, global: { plugins: plugins() } })
    wrapper.findComponent(QDialog).vm.$emit('show')
    await vi.waitFor(() => expect(inBody('group-message')?.textContent).toBe('groups unavailable'))
    wrapper.unmount()
  })

  it('stays open with the reason when the node refuses to save or delete', async () => {
    const group = { id: 'group:a', name: 'Readers', speakers: ['speaker:rhizome:home:spk-reader'] }
    rhizome.state.speakerGroups.alice = [group]
    server.use(...rhizome({ 'POST /api/account/speaker-groups': () => HttpResponse.json({ error: 'groups are read-only' }, { status: 503 }) }))
    const wrapper = await open({ group })
    inBody('group-save').click()
    await vi.waitFor(() => expect(inBody('group-message')?.textContent).toBe('groups are read-only'))
    inBody('group-delete').click()
    await flushPromises()
    await vi.waitFor(() => expect(inBody('group-message')?.textContent).toBe('groups are read-only'))
    expect(wrapper.emitted('saved')).toBeUndefined()
    expect(wrapper.emitted('deleted')).toBeUndefined()
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(rhizome.state.speakerGroups.alice).toEqual([group])
    wrapper.unmount()
  })

  it('keeps what was typed while it closes, and starts from the group again when reopened', async () => {
    const group = { id: 'group:a', name: 'Readers', speakers: ['speaker:rhizome:home:spk-reader'] }
    rhizome.state.speakerGroups.alice = [group]
    const wrapper = await open({ group })
    const name = inBody('group-name')
    name.value = 'Changed'
    name.dispatchEvent(new Event('input'))
    await flushPromises()
    await wrapper.setProps({ modelValue: false })
    expect(wrapper.vm.name).toBe('Changed')
    await wrapper.setProps({ modelValue: true })
    await vi.waitFor(() => expect(inBody('group-name')?.value).toBe('Readers'))
    wrapper.unmount()
  })

  it('closes on Cancel without saving', async () => {
    const wrapper = await open()
    inBody('group-cancel').click()
    await vi.waitFor(() => expect(wrapper.emitted('update:modelValue')).toEqual([[false]]))
    expect(wrapper.emitted('saved')).toBeUndefined()
    wrapper.unmount()
  })
})
