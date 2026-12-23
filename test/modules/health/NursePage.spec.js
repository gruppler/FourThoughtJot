import { describe, expect, it } from 'vitest'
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
