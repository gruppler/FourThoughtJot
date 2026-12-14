import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { memoryRouter } from '../helpers/app.js'
import { useRouteDialog } from 'src/composables/route-dialog.js'

const Page = defineComponent({ setup: () => ({ dialog: useRouteDialog('review') }), render: () => h('div') })

async function mountPage (path) {
  const router = memoryRouter([{ path: '/t/:id', component: Page }])
  await router.push(path)
  const wrapper = mount(Page, { global: { plugins: [router] } })
  return { router, dialog: wrapper.vm.dialog }
}

describe('useRouteDialog', () => {
  it('opens as a history entry in the hash, keeping the path and query', async () => {
    const { router, dialog } = await mountPage('/t/1?peer=p')
    expect(dialog.open.value).toBe(false)
    await dialog.setOpen(true)
    expect(router.currentRoute.value.fullPath).toBe('/t/1?peer=p#review')
    expect(dialog.open.value).toBe(true)
  })

  it('closes on Back', async () => {
    const { router, dialog } = await mountPage('/t/1')
    await dialog.setOpen(true)
    router.back()
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/t/1'))
    expect(dialog.open.value).toBe(false)
  })

  it('goes back over its own entry when the one before is the page without it', async () => {
    const { router, dialog } = await mountPage('/t/1')
    await dialog.setOpen(true)
    const back = vi.spyOn(router, 'back').mockImplementation(() => {})
    Object.defineProperty(router.options.history, 'state', { value: { back: '/t/1' }, configurable: true })
    dialog.setOpen(false)
    expect(back).toHaveBeenCalledTimes(1)
  })

  it('replaces the hash when it was reached with the dialog open', async () => {
    const { router, dialog } = await mountPage('/t/1#review')
    expect(dialog.open.value).toBe(true)
    await dialog.setOpen(false)
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/t/1')
  })

  describe('over another dialog', () => {
    const Two = defineComponent({
      setup: () => ({ outer: useRouteDialog('compose'), inner: useRouteDialog('reset') }),
      render: () => h('div')
    })

    async function mountTwo (path) {
      const router = memoryRouter([{ path: '/', component: Two }])
      await router.push(path)
      const wrapper = mount(Two, { global: { plugins: [router] } })
      return { router, ...wrapper.vm }
    }

    it('opens on top, keeping the one under it open', async () => {
      const { router, outer, inner } = await mountTwo('/#compose')
      await inner.setOpen(true)
      expect(router.currentRoute.value.fullPath).toBe('/#compose/reset')
      expect(outer.open.value).toBe(true)
      expect(inner.open.value).toBe(true)
    })

    it('closes alone, back to the one under it', async () => {
      const { router, outer, inner } = await mountTwo('/#compose/reset')
      await inner.setOpen(false)
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/#compose')
      expect(outer.open.value).toBe(true)
    })

    it('goes when the one under it closes', async () => {
      const { router, outer, inner } = await mountTwo('/#compose/reset')
      await outer.setOpen(false)
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/')
      expect(inner.open.value).toBe(false)
    })
  })
})

