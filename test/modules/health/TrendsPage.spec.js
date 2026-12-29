import { describe, expect, it } from 'vitest'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { nameOf, tagOf } from 'src/modules/health/words.js'
import { openHealth, until } from './mount.js'
import { setupPage } from './setup-page.js'

installQuasarPlugin()
setupPage()

const weight = { id: 1, type: 'statement', tag: 'weight', value: '175', timestamp: new Date().toISOString() }
const field = (found) => (found.element.matches('input') ? found : found.find('input'))
const POST = '/api/dashboard/trackable_defs'

async function openForm (changes) {
  const page = await openHealth('/health/trends', changes)
  await page.find('track-new').trigger('click')
  await page.find('start-tracking').trigger('click')
  return page
}

describe('tracking something new', () => {
  it('offers what has no readings yet, each leading to its own page', async () => {
    const { find, all, router } = await openHealth('/health/trends', { entries: [weight] })
    expect(all('trend').map((t) => t.attributes('data-tag'))).toEqual(['weight'])
    await find('track-new').trigger('click')
    expect(all('track-choice').map((c) => c.text())).toEqual(['Heart rate', 'Mood', 'Stress', 'Fiber'])
    await all('track-choice')[1].trigger('click')
    await until(() => find('reading').exists())
    expect(router.currentRoute.value.path).toBe('/health/trends/mood')
  })

  it('can be put away again', async () => {
    const { find } = await openHealth('/health/trends', { definitions: [] })
    await find('track-new').trigger('click')
    expect(find('track-choice').exists()).toBe(false)
    await find('track-close').trigger('click')
    expect(find('track-choices').exists()).toBe(false)
  })

  it('is not offered while the Nurse cannot record readings', async () => {
    const { find } = await openHealth('/health/trends', { inference: { available: false } })
    expect(find('track-new').exists()).toBe(false)
  })

  it('takes a name, and opens the page of what it made', async () => {
    const { find, calls, router } = await openForm()
    expect(find('tracking-create').attributes('disabled')).toBeDefined()
    await find('tracking-form').trigger('submit')
    await field(find('tracking-tag')).setValue(' Blood sugar ')
    await field(find('tracking-unit')).setValue('mg/dL')
    await find('tracking-form').trigger('submit')
    await until(() => find('reading').exists())
    expect(router.currentRoute.value.path).toBe('/health/trends/bloodSugar')
    expect(calls.filter((c) => c.path === POST).map((c) => c.body)).toEqual([
      { tag: 'bloodSugar', description: 'Blood sugar', unit: 'mg/dL', category: 'measured', chart_defaults: { kind: 'measurement', aggregation: 'none', display: 'trend' } }
    ])
  })

  it('tracks a length of time in minutes, unless another unit is given', async () => {
    const { find, calls } = await openForm()
    const unit = () => field(find('tracking-unit'))
    const choose = (n) => find('tracking-kind').findAll('[role="radio"]')[n].trigger('click')
    await field(find('tracking-tag')).setValue('Workout')
    await choose(3)
    expect(unit().element.value).toBe('min')
    await choose(0)
    expect(unit().element.value).toBe('')
    await unit().setValue('h')
    await choose(3)
    expect(unit().element.value).toBe('h')
    await find('tracking-form').trigger('submit')
    await until(() => find('reading').exists())
    expect(calls.filter((c) => c.path === POST).map((c) => c.body)).toEqual([
      { tag: 'workout', description: 'Workout', unit: 'h', category: 'measured', chart_defaults: { kind: 'session', aggregation: 'sum', display: 'trend' } }
    ])
  })

  it('opens what is tracked already instead of making it twice', async () => {
    const { find, calls, router } = await openForm({ entries: [weight] })
    await field(find('tracking-tag')).setValue('WEIGHT')
    await find('tracking-form').trigger('submit')
    await until(() => router.currentRoute.value.path === '/health/trends/weight')
    expect(calls.filter((c) => c.path === POST)).toEqual([])
  })

  it('says why it could not, keeping what was typed', async () => {
    const { find, wrapper, state } = await openForm()
    state.failing[POST] = { status: 400, error: 'Not that one' }
    await field(find('tracking-tag')).setValue('Water')
    await find('tracking-form').trigger('submit')
    await until(() => wrapper.text().includes('Not that one'))
    expect(field(find('tracking-tag')).element.value).toBe('Water')
  })
})

describe('the tag for a name', () => {
  it.each([
    ['Blood sugar', 'bloodSugar'], ['  steps ', 'steps'], ['LDL cholesterol', 'LDL_cholesterol'],
    ['Vitamin B12', 'vitaminB12'], ['Heart-rate (max)', 'heartRateMax'], ['Café visits', 'café_visits'], ['睡眠 時間', '睡眠_時間'], ['!?', '']
  ])('%s is %s', (name, tag) => expect(tagOf(name)).toBe(tag))

  it('reads as it was written', () => {
    for (const name of ['Blood sugar', 'LDL cholesterol', 'Vitamin B12', 'Café visits', '5 km run']) expect(nameOf(tagOf(name))).toBe(name)
  })
})
