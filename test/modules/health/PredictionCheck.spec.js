import { describe, expect, it } from 'vitest'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { reading, stamp } from '../../msw/self-health.js'
import { openHealth, until } from './mount.js'
import { setupPage } from './setup-page.js'
import { dayOf } from 'src/modules/health/rules.js'

installQuasarPlugin()
setupPage()

const prediction = (tags = ['fiber', 'weight'], values = [30, -2], ago = 14) =>
  reading(JSON.stringify(tags), JSON.stringify(values), ago, { type: 'prediction', evaluate_at: dayOf(Date.parse(stamp(1))) })
const kept = [reading('weight', 176, 15), reading('weight', 174.6, 2), reading('fiber', 20, 10), reading('fiber', 28, 5)]
const opened = async (entries, changes) => {
  const page = await openHealth('/health', { entries, ...changes })
  await until(() => page.find('check-result').exists())
  return page
}

describe('a prediction whose day has come', () => {
  it('says what was predicted, and what happened, without judging', async () => {
    const { find } = await opened([prediction(), ...kept])
    expect(find('check-predicted').text()).toBe('Fiber at 30 g → weight down about 2 lb')
    expect(find('check-result').text()).toBe('Your weight went down 1.4 lb. You logged fiber on 2 days, 24 g on average.')
    expect(find('check').text()).not.toMatch(/\b(more|less|right|wrong|correct)\b/i)
  })

  it('says when the outcome was not measured, offers a field, and takes a late reading for it', async () => {
    const { find } = await opened([prediction(), kept[0]], {
      nurse: () => [{ kind: 'trackable', payload: { type: 'statement', tag: 'weight', value: '175', verity: 0.9, valence: 0 } }]
    })
    expect(find('check-result').text()).toMatch(/^Your weight hasn't been measured since .+\. No fiber was logged in that time\.$/)
    await find('check').find('input').setValue('175')
    await find('check').find('form').trigger('submit')
    await until(() => find('check-result').text().includes('went down 1 lb'))
    expect(find('check-result').text()).toContain('Measured ')
  })

  it('is not there with nothing from before to compare with', async () => {
    const { find } = await openHealth('/health', { entries: [prediction(), kept[1], prediction(['caffeine', 'heartRate'], [200, 4])] })
    await until(() => find('trend').exists())
    expect(find('check').exists()).toBe(false)
  })

  it('says so when what it had from before is gone', async () => {
    const page = await openHealth('/health', { entries: [prediction(), kept[0]] })
    await until(() => page.find('check-result').exists())
    page.state.entries.splice(1)
    await page.health.loadHistory('weight')
    await until(() => page.find('check-result').text().startsWith('There is no weight'))
    expect(page.find('check-result').text()).not.toContain('measured since')
  })

  it('asks about the amount and the days, and can be skipped, telling no one', async () => {
    const { find, runsOf, wrapper } = await opened([prediction(), ...kept])
    expect(find('check-made').text()).toMatch(/^What the Doctor predicted on \w+ \d+/)
    expect(wrapper.find('.prediction-check__asked').text()).toMatch(/^Was your fiber about 30 g from \w+ \d+.* to \w+ \d+.*\?$/)
    await find('check-skip').trigger('click')
    await until(() => !find('check').exists())
    expect(runsOf('nurse')).toEqual([])
  })

  it('shows one about something no longer tracked', async () => {
    const { find } = await opened([prediction(['walking', 'balance'], [20, 1]), reading('balance', 3, 15)])
    expect(find('check-predicted').text()).toBe('Walking at 20 → balance up about 1')
    expect(find('check').find('input').exists()).toBe(false)
  })

  it('sends the answer to the Nurse once, and goes', async () => {
    const { find, all, runsOf } = await opened([prediction(), ...kept])
    expect(all('check-answer').map((b) => b.text())).toEqual(['Yes', 'Some of the time', 'No'])
    await all('check-answer')[1].trigger('click')
    await all('check-answer')[1].trigger('click')
    await until(() => !find('check').exists())
    expect(runsOf('nurse')).toHaveLength(1)
    expect(runsOf('nurse')[0].prompt).toMatch(/^Between .+ and .+, I kept fiber at about 30 g some of the time\.$/)
    expect(runsOf('nurse')[0].prompt).not.toContain('weight')
  })

  it('keeps the question when the answer could not be saved', async () => {
    const { find, all } = await opened([prediction(), ...kept], { nurse: () => { throw new Error('No model') } })
    await all('check-answer')[0].trigger('click')
    await until(() => find('check-error').exists())
    expect(find('check-error').text()).toBe('Your answer wasn\'t saved: No model')
    expect(all('check-answer')).toHaveLength(3)
  })

  it('shows three at most', async () => {
    const { all } = await opened([reading('weight', 176, 30), ...[1, 2, 3, 4].map((n) => prediction(['fiber', 'weight'], [n, -1], 13 + n))])
    expect(all('check')).toHaveLength(3)
  })
})
