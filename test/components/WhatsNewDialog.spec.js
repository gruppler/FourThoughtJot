import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { plugins, resetApp } from '../helpers/app.js'
import { APP_VERSION, LAST_SEEN_KEY, forgetSeenAtLoad } from 'src/utils/changelog.js'
import WhatsNewDialog from 'src/components/WhatsNewDialog.vue'

installQuasarPlugin()
enableAutoUnmount(afterEach)
beforeEach(() => {
  localStorage.clear()
  forgetSeenAtLoad()
})
afterEach(() => resetApp())

const LIST = [
  { version: '0.9.0', date: '2026-12-01', changes: [{ type: 'fixed', description: 'Old fix.' }] },
  {
    version: '1.0.0',
    date: '2026-12-18',
    changes: [
      { type: 'added', description: 'Find thoughts by **their words**.' },
      { type: 'removed', description: 'An old button.' }
    ]
  }
]

const inBody = (name) => [...document.body.querySelectorAll(`[data-test="${name}"]`)]

function mountDialog (list = LIST) {
  return mount(WhatsNewDialog, { props: { modelValue: true, list }, attachTo: document.body, global: { plugins: plugins() } })
}

describe('WhatsNewDialog', () => {
  it('lists releases newest first, marking those since the version last seen, and marks this version seen', async () => {
    localStorage.setItem(LAST_SEEN_KEY, '0.9.0')
    mountDialog()
    await vi.waitFor(() => expect(inBody('whats-new-release')).toHaveLength(2))
    const [newest, oldest] = inBody('whats-new-release')
    expect(newest.textContent).toContain('1.0.0')
    expect(newest.querySelector('[data-test="whats-new-badge"]')).not.toBeNull()
    expect(oldest.querySelector('[data-test="whats-new-badge"]')).toBeNull()
    await vi.waitFor(() => expect(localStorage.getItem(LAST_SEEN_KEY)).toBe(APP_VERSION))
  })

  it('shows inline Markdown (safeMarkdown, tested on its own, sanitises it)', async () => {
    mountDialog()
    await vi.waitFor(() => expect(inBody('whats-new-change')).toHaveLength(3))
    expect(inBody('whats-new-change')[0].querySelector('strong').textContent).toBe('their words')
  })

  it('marks nothing New when no version was seen before', async () => {
    mountDialog()
    await vi.waitFor(() => expect(inBody('whats-new-release')).toHaveLength(2))
    expect(inBody('whats-new-badge')).toHaveLength(0)
  })

  it('says when there are no releases yet', async () => {
    mountDialog([])
    await vi.waitFor(() => expect(inBody('whats-new-empty')).toHaveLength(1))
  })

  it('reads the app\'s own changelog by default', async () => {
    mount(WhatsNewDialog, { props: { modelValue: true }, attachTo: document.body, global: { plugins: plugins() } })
    await vi.waitFor(() => expect(inBody('whats-new')).toHaveLength(1))
  })

  it('asks to close', async () => {
    const wrapper = mountDialog()
    await vi.waitFor(() => expect(inBody('whats-new')).toHaveLength(1))
    wrapper.findComponent({ name: 'QDialog' }).vm.$emit('update:modelValue', false)
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
  })
})
