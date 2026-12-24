import { describe, expect, it } from 'vitest'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QSelect } from 'quasar'
import { reading, stamp } from '../../msw/self-health.js'
import { openHealth, until } from './mount.js'
import { setupPage } from './setup-page.js'

installQuasarPlugin()
setupPage()

const report = (daysAgo, extra = {}, status = 'saved') => ({
  filename: `report-${daysAgo}.json`,
  timestamp: stamp(daysAgo),
  status,
  report: {
    context_summary: `## Today\n\nSteady for **${daysAgo}** days.`,
    predictions: [{ tag: ['fiber', 'weight'], value: [30, -2], evaluate_at: '2026-12-30', reasoning: 'Fiber fills.' }],
    statements: [{ tag: ['caffeine', 'stress'], r: 0.82, reasoning: 'Seen on four days.' }],
    questions: [{ tag: 'heartRate', reasoning: 'It tells how you rest.' }, { tag: 'nightSweats', reasoning: 'New.' }],
    ...extra
  }
})
const days = (n) => Array.from({ length: n }, (_, i) => reading('mood', 6, i))

describe('the reports', () => {
  it('shows the latest in words, and an earlier one when chosen', async () => {
    const { find, wrapper, router } = await openHealth('/health/reports', { reports: [report(1), report(9)] })
    await until(() => find('report-summary').exists())
    expect(find('report-summary').html()).toContain('<strong>1</strong>')
    expect(find('report-predictions').text()).toContain('Fiber at 30 g → weight down about 2 lb')
    expect(find('report-links').text()).toContain('Caffeine and stress rise together, strongly')
    expect(find('report-questions').text()).toContain('Night sweats')
    wrapper.findComponent(QSelect).vm.$emit('update:modelValue', 'report-9.json')
    await until(() => find('report-summary').exists() && find('report-summary').text().includes('9 days'))
    expect(router.currentRoute.value.query).toEqual({ report: 'report-9.json' })
  })

  it('offers to save again what was not saved', async () => {
    const { find, calls } = await openHealth('/health/reports', { reports: [report(1, {}, 'failed')] })
    await until(() => find('unsaved').exists())
    await find('retry-saving').trigger('click')
    await until(() => !find('unsaved').exists())
    expect(calls).toEqual([{ path: '/api/dashboard/daily_report/retry', body: { filename: 'report-1.json' } }])
  })

  it('says there are none, and what the Doctor does', async () => {
    const { find } = await openHealth('/health/reports')
    expect(find('no-reports').text()).toContain('The Doctor looks for patterns')
    expect(find('ask-doctor').text()).toBe('Ask the Doctor')
  })
})

describe('the Doctor\'s questions', () => {
  it('are fields on the Health page until there is a newer reading', async () => {
    const { all, find } = await openHealth('/health', { reports: [report(2)], entries: [reading('heartRate', 60, 5)] })
    expect(all('question').map((q) => q.attributes('data-tag'))).toEqual(['heartRate', 'nightSweats'])
    expect(find('questions').text()).toContain('Why this matters')
    expect(all('question')[1].find('[data-test="start-tracking"]').exists()).toBe(true)
  })

  it('can be about something new, which begins to be tracked', async () => {
    const { all, find, calls } = await openHealth('/health', { reports: [report(2)], entries: [reading('heartRate', 60, 1)] })
    expect(all('question')).toHaveLength(1)
    await find('start-tracking').trigger('click')
    expect(find('tracking-name').element.value ?? find('tracking-name').find('input').element.value).toBe('Night sweats')
    await find('tracking-form').trigger('submit')
    await until(() => find('question').find('[data-test="reading"]').exists())
    expect(calls).toEqual([{
      path: '/api/dashboard/trackable_defs',
      body: { tag: 'nightSweats', description: 'Night sweats', unit: null, category: 'measured', chart_defaults: { kind: 'measurement', aggregation: 'none', display: 'trend' } }
    }])
  })
})

describe('what is next', () => {
  it('is nothing before there is enough', async () => {
    const { find } = await openHealth('/health', { entries: days(2) })
    expect(find('next').exists()).toBe(false)
  })

  it('is the Doctor after three days, who works only when asked', async () => {
    const { find, all, runsOf, state } = await openHealth('/health', { entries: days(3), result: { status: 'running' } })
    expect(all('next-action')).toHaveLength(1)
    expect(find('next-text').text()).toContain('You\'ve logged 3 days.')
    expect(runsOf('doctor')).toEqual([])
    await find('next-action').trigger('click')
    await until(() => find('agent-working').exists())
    expect(find('next-action').exists()).toBe(false)
    state.reports.unshift(report(0))
    state.result = { status: 'completed', result: { report: {} } }
    await until(() => find('agent-news').exists() && find('report').exists())
    expect(find('agent-news').text()).toContain('The Doctor\'s report is ready.')
    expect(runsOf('doctor')).toHaveLength(1)
  })

  it('says why the Doctor could not finish, and lets it be asked again', async () => {
    const { find } = await openHealth('/health', { entries: days(3), result: { status: 'failed', error: 'Out of budget' } })
    await find('next-action').trigger('click')
    await until(() => find('agent-news').exists())
    expect(find('agent-news').text()).toContain('Out of budget')
    expect(find('next-action').text()).toBe('Ask the Doctor')
  })

  it('is the story after seven, with what it should know', async () => {
    const { find, runsOf } = await openHealth('/health', { entries: days(7), reports: [report(0)], result: { status: 'completed', result: { submission: { outcome: 'incomplete' } } } })
    await find('next-notes').setValue('Asthma as a child.')
    await find('next-action').trigger('click')
    await until(() => find('agent-news').exists())
    expect(runsOf('specialist')).toEqual([{ agent_kwargs: { mode: 'balanced', notes: 'Asthma as a child.' } }])
    expect(find('agent-news').text()).toContain('couldn\'t complete your story')
  })

  it('offers no agent while none can work', async () => {
    const { find } = await openHealth('/health', { entries: days(3), inference: { available: false, reason: 'No model' } })
    expect(find('next').exists()).toBe(false)
  })

  it('never says how it works inside', async () => {
    const { wrapper } = await openHealth('/health', { entries: days(7), reports: [report(5)] })
    expect(wrapper.text()).not.toMatch(/trackable|stake|verity|protocol/i)
  })
})
