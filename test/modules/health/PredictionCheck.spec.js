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

  it('says when there is nothing from before to compare with', async () => {
    const { find } = await opened([prediction(), kept[1]])
    expect(find('check-result').text()).toMatch(/^There is no weight from before .+ to compare with\./)
  })

  it('shows one about something no longer tracked', async () => {
    const { find } = await opened([prediction(['walking', 'balance'], [20, 1])])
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
    const { all } = await opened([1, 2, 3, 4].map((n) => prediction(['fiber', 'weight'], [n, -1], 13 + n)))
    expect(all('check')).toHaveLength(3)
  })
})
