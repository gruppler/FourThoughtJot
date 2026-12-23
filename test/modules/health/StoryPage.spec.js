import { describe, expect, it } from 'vitest'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { stamp } from '../../msw/self-health.js'
import { openHealth, until } from './mount.js'
import { setupPage } from './setup-page.js'

installQuasarPlugin()
setupPage()

const version = (n, extra) => ({ version: `health_mark_${n}`, created_at: stamp(20 - n), mode: 'balanced', case_study: `Story ${n}.`, approved: true, ...extra })
const story = ({ draft = true } = {}) => ({
  story: {
    active_version: 'health_mark_2',
    draft: draft ? version(3, { approved: false, change_log: '- Adds sleep' }) : null,
    versions: [version(1), version(2)]
  }
})
const body = (selector) => document.body.querySelector(`[data-test="${selector}"]`)

describe('the story', () => {
  it('shows an update’s changes above its text, and approves what is shown', async () => {
    const { find, calls } = await openHealth('/health/story', story())
    const draft = find('draft').text()
    expect(draft.indexOf('Adds sleep')).toBeLessThan(draft.indexOf('Story 3.'))
    expect(find('story-text').text()).toContain('Story 2.')
    await find('approve').trigger('click')
    await until(() => !find('draft').exists() && find('story-text').text().includes('Story 3.'))
    expect(calls).toEqual([{ path: '/api/specialist/approve', body: { version: 'health_mark_3', expected_active: 'health_mark_2' } }])
  })

  it('asks before dismissing an update', async () => {
    const { find, calls } = await openHealth('/health/story', story())
    await find('dismiss').trigger('click')
    await until(() => body('dismiss-confirm'))
    expect(calls).toEqual([])
    body('dismiss-confirm').click()
    await until(() => !find('draft').exists())
    expect(calls.map((c) => c.path)).toEqual(['/api/specialist/dismiss'])
    expect(find('story-text').text()).toContain('Story 2.')
  })

  it('reads the story again when it changed elsewhere, and says so', async () => {
    const { find, state } = await openHealth('/health/story', story())
    Object.assign(state.story, { active_version: 'health_mark_1', draft: null })
    await find('approve').trigger('click')
    await until(() => find('story-error').exists() && !find('draft').exists())
    expect(find('story-error').text()).toContain('changed somewhere else')
    expect(find('story-text').text()).toContain('Story 1.')
  })

  it('reads an earlier version, and restores it', async () => {
    const { find, calls, router } = await openHealth('/health/story?version=health_mark_1', story({ draft: false }))
    await until(() => find('restore').exists())
    expect(find('story-text').text()).toContain('Story 1.')
    await find('restore').trigger('click')
    await until(() => !find('restore').exists())
    expect(calls[0].body).toEqual({ version: 'health_mark_1', expected_active: 'health_mark_2' })
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('offers to write the first one instead of a blank page', async () => {
    const { find, wrapper, runsOf } = await openHealth('/health/story')
    expect(find('no-story').text()).toBe('Your story isn\'t written yet.')
    expect(wrapper.text()).toContain('Tell your story so far.')
    expect(find('how-much').exists()).toBe(false)
    await find('write-story').trigger('click')
    await until(() => runsOf('specialist').length)
    expect(runsOf('specialist')).toEqual([{ agent_kwargs: { mode: 'balanced' } }])
  })

  it('shows its beginning on the Health page', async () => {
    const { find } = await openHealth('/health', story({ draft: false }))
    expect(find('story').text()).toContain('Story 2.')
  })
})
