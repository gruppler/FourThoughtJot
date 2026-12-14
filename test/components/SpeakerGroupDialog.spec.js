import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QDialog } from 'quasar'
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
})
