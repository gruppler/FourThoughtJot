import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { memoryRouter } from '../helpers/app.js'
import { isWithin, useNavSection } from 'src/composables/nav-section.js'

const NAV = [{ to: '/', threads: true }, { to: '/chat', threads: true }, { to: '/health', threads: true }, { to: '/settings' }]
let position
beforeEach(() => {
  position = 0
  sessionStorage.clear()
  vi.spyOn(window.history, 'state', 'get').mockImplementation(() => ({ position }))
})
afterEach(() => vi.restoreAllMocks())

/** Opens the app at `path`, as a load or reload does. */
async function open (path) {
  const router = memoryRouter([{ path: '/:any(.*)*', component: { render: () => null } }])
  await router.push(path)
  const wrapper = mount(defineComponent({ setup: () => useNavSection(ref(NAV)), render: () => h('div') }), { global: { plugins: [router] } })
  // The browser's history: a link goes one on; Back and Forward go to a place.
  const go = async (to, at = position + 1) => { position = at; await router.push(to) }
  return { go, section: () => wrapper.vm.section }
}

describe('useNavSection', () => {
  it('is the entry whose page, or a page below it, is open', async () => {
    const { go, section } = await open('/compose')
    expect(section()).toBe('/')
    for (const [path, to] of [['/health/trends/weight', '/health'], ['/chat', '/chat'], ['/settings', '/settings'], ['/healthy', null], ['/options', null]]) {
      await go(path)
      expect(section(), path).toBe(to)
    }
  })

  it('for a thread is where it was opened from, through further threads', async () => {
    const { go, section } = await open('/health')
    await go('/t/1')
    expect(section()).toBe('/health')
    await go('/t/2')
    expect(section()).toBe('/health')
    await go('/')
    await go('/t/1')
    expect(section()).toBe('/')
  })

  it('is the feed for a thread opened by its address, or from a page that shows none', async () => {
    const { go, section } = await open('/t/1')
    expect(section()).toBe('/')
    await go('/settings')
    await go('/t/1')
    expect(section()).toBe('/')
  })

  it('is found again on Back, and by a reload', async () => {
    const { go, section } = await open('/health')
    await go('/t/1')
    await go('/')
    await go('/t/2')
    await go('/t/1', 1)
    expect(section()).toBe('/health')
    expect((await open('/t/1')).section()).toBe('/health')
  })
})

it('isWithin keeps the feed to itself', () => {
  expect(isWithin('/settings', '/')).toBe(false)
})
