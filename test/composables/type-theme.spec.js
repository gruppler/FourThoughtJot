import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { useComposerStore } from 'src/stores/composer.js'
import { useTypeTheme } from 'src/composables/type-theme.js'

installQuasarPlugin()

const root = document.body
const cssVar = (name) => root.style.getPropertyValue(name)
const theme = () => [cssVar('--q-primary'), cssVar('--jot-on-primary'), cssVar('--jot-primary-ink')]
const inverse = () => cssVar('--jot-inverse-ink')

const Host = defineComponent({
  setup () {
    useTypeTheme()
    return () => h('p')
  }
})

let wrapper
function mountHost () {
  wrapper = mount(Host, { global: { plugins: plugins() } })
  return wrapper
}

beforeEach(() => {
  atNodeOrigin()
  for (const name of ['--q-primary', '--jot-on-primary', '--jot-primary-ink', '--jot-inverse-ink']) root.style.removeProperty(name)
})
afterEach(async () => {
  wrapper?.vm.$q.dark.set(false)
  wrapper?.unmount()
  wrapper = null
  await resetApp()
})

const NEAR_BLACK = 'rgba(0, 0, 0, 0.87)'

describe('useTypeTheme', () => {
  it('starts from statement before any draft loads', () => {
    mountHost()
    expect(theme()).toEqual(['#9ccc65', NEAR_BLACK, '#33691e'])
  })

  it.each([
    ['statement', '#9ccc65', NEAR_BLACK, '#33691e', '#9ccc65'],
    ['reflection', '#039be5', NEAR_BLACK, '#0277bd', '#039be5'],
    ['prediction', '#fb8c00', NEAR_BLACK, '#b35c00', '#fb8c00'],
    ['question', '#7e57c2', '#ffffff', '#4527a0', '#9575cd']
  ])('follows the draft type %s on both themes', async (type, primary, on, lightInk, darkInk) => {
    const host = mountHost()
    useComposerStore().update({ type })
    await flushPromises()
    expect(theme()).toEqual([primary, on, lightInk])
    // An inverted surface takes the other theme's ink.
    expect(inverse()).toBe(darkInk)
    host.vm.$q.dark.set(true)
    await flushPromises()
    expect(theme()).toEqual([primary, on, darkInk])
    expect(inverse()).toBe(lightInk)
    host.vm.$q.dark.set(false)
    await flushPromises()
    expect(theme()).toEqual([primary, on, lightInk])
  })

  it('falls back to statement for an unknown type', async () => {
    mountHost()
    const composer = useComposerStore()
    composer.update({ type: 'question' })
    await flushPromises()
    composer.draft.type = 'opinion'
    await flushPromises()
    expect(theme()).toEqual(['#9ccc65', NEAR_BLACK, '#33691e'])
  })

  it('stops following on unmount', async () => {
    const host = mountHost()
    host.unmount()
    wrapper = null
    useComposerStore().update({ type: 'question' })
    await flushPromises()
    expect(cssVar('--q-primary')).toBe('#9ccc65')
  })
})
