import { describe, expect, it, vi } from 'vitest'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { proposed } from '../../msw/self-health.js'
import { openHealth, until } from './mount.js'
import { setupPage } from './setup-page.js'
import { NURSE_COMMANDS } from 'src/modules/health/nurse-commands.js'
import { useNurseStore } from 'src/modules/health/stores/nurse.js'
import messages from 'src/modules/health/i18n/en-US/index.js'

installQuasarPlugin()
setupPage()

const ready = (find) => until(() => find('chat-commands-open').exists() && find('chat-commands-open').attributes('disabled') === undefined)

describe('the Nurse\'s conversation', () => {
  it('has commands of its own, which fill the box', async () => {
    const { find, all, health } = await openHealth('/health/chat')
    await ready(find)
    await find('chat-commands-open').trigger('click')
    await until(() => all('chat-command').length)
    expect(all('chat-command').map((c) => c.find('.text-weight-medium').text().slice(1))).toEqual(['recap', 'compare', 'gaps', 'note', 'explain', 'visit', 'clear'])
    expect(all('chat-command')[0].text()).toContain('How the last week went')
    await all('chat-command')[0].trigger('click')
    expect(health.draft).toBe(messages.cmdRecap)
  })

  it('has every command\'s text', () => {
    for (const { prompt, help, fixed } of NURSE_COMMANDS.filter((c) => c.prompt)) {
      for (const key of [prompt, help, ...(fixed ? [] : [`${prompt}Attached`])]) expect(messages[key.replace('health.', '')], key).toBeTruthy()
    }
  })

  it('points a message at a thought', async () => {
    const { find, runsOf } = await openHealth('/health/chat', { nurse: () => [proposed('weight', 1)] })
    await ready(find)
    expect(find('chat-reference-open').exists()).toBe(true)
    const nurse = useNurseStore()
    nurse.attach({ id: 12, type: 'reflection', thought: 'Slept seven hours.' })
    await nurse.send('Was that usual?')
    expect(runsOf('nurse')[0].prompt).toContain('Was that usual?\n\nThoughts I\'m referring to:\n- [#12]')
  })

  it('has no switch for thinking, which Self-Health does not offer', async () => {
    const { find, runsOf } = await openHealth('/health/chat')
    await ready(find)
    await useNurseStore().send('Hello')
    expect(find('chat-think').exists()).toBe(false)
    expect(runsOf('nurse')[0].agent_kwargs).not.toHaveProperty('enable_thinking')
  })

  it('shares what is being written with the field on the Health page', async () => {
    const { find, router } = await openHealth()
    await find('tell-input').setValue('I slept bad')
    await find('open-chat').trigger('click')
    await until(() => find('input').exists())
    expect(find('input').element.value).toBe('I slept bad')
    await find('input').setValue('I slept badly')
    await router.push('/health')
    await until(() => find('tell-input').exists())
    expect(find('tell-input').element.value).toBe('I slept badly')
  })
})

describe('the conversation on another device', () => {
  const asked = [{ role: 'user', content: 'Was that usual?' }]
  const running = [{ run_id: 'field-run', status: 'in_progress' }, { run_id: 'chat-run', status: 'in_progress' }]

  it('has the run that answers it followed, and saved when that device is gone', async () => {
    const { state } = await openHealth('/health/chat', { messages: asked, revision: 1, runs: running, answering: 'chat-run' })
    const nurse = useNurseStore()
    await until(() => nurse.running)
    expect(nurse.tellsChanges).toBe(true)
    // That device is given a few seconds to save the answer.
    await until(() => !nurse.running, 9000)
    expect(state.asked).toEqual(['chat-run'])
    expect(state.messages).toEqual([...asked, { role: 'assistant', content: 'Ready for review.' }])
  }, 12_000)

  it('has a run for a field on the page left alone, also where Self-Health cannot tell which is which', async () => {
    for (const answering of ['an-earlier-run', undefined]) {
      const { state, wrapper } = await openHealth('/health/chat', { messages: asked, revision: 1, runs: running, answering })
      const nurse = useNurseStore()
      await until(() => nurse.loaded && !nurse.joining)
      await new Promise((resolve) => setTimeout(resolve, 100))
      expect(nurse.running).toBe(false)
      expect(nurse.tellsChanges).toBe(answering !== undefined)
      expect(state.asked).toEqual([])
      wrapper.unmount()
      nurse.reset()
    }
  })

  it('is told which run is the conversation\'s, and not of one for a field', async () => {
    const { health, runsOf } = await openHealth('/health/chat')
    await useNurseStore().send('Hello')
    expect(runsOf('nurse')[0].conversation).toBe(true)
    await health.saveReading('weight', '170')
    expect(runsOf('nurse')[1]).not.toHaveProperty('conversation')
  })

  it('is listened for where Self-Health says when it changes, not where it cannot', async () => {
    const opened = []
    vi.stubGlobal('WebSocket', class { constructor (url) { opened.push(url) } close () {} })
    try {
      for (const answering of [undefined, null]) {
        const { wrapper } = await openHealth('/health/chat', { answering })
        await until(() => useNurseStore().loaded)
        await new Promise((resolve) => setTimeout(resolve, 100))
        expect(opened.filter((url) => url.endsWith('/apps/self-health/ws/nurse-events'))).toHaveLength(answering === null ? 1 : 0)
        wrapper.unmount()
      }
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
