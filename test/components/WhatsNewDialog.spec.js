import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QTooltip } from 'quasar'
import { plugins, resetApp } from '../helpers/app.js'
import { APP_VERSION, LAST_SEEN_KEY, forgetSeenAtLoad } from 'src/utils/changelog.js'
import WhatsNewDialog from 'src/components/WhatsNewDialog.vue'
import { useSettingsStore } from 'src/stores/settings.js'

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

const many = (n) => Array.from({ length: n }, (_, i) => ({ version: `0.${i + 1}.0`, date: '2026-01-01', changes: [{ type: 'fixed', description: `Fix ${i + 1}.` }] }))
const versions = (section) => [...section.querySelectorAll('[data-test="whats-new-release-version"]')].map((v) => v.dataset.version)
const section = (name) => document.body.querySelector(`[data-test="whats-new-${name}"]`)

describe('WhatsNewDialog', () => {
  it('lists the releases since the version last seen apart from the earlier ones, and marks this version seen', async () => {
    localStorage.setItem(LAST_SEEN_KEY, '0.9.0')
    mountDialog()
    await vi.waitFor(() => expect(section('fresh')).not.toBeNull())
    expect(versions(section('fresh'))).toEqual(['1.0.0'])
    expect(section('fresh').querySelector('[data-test="whats-new-latest"]')).not.toBeNull()
    expect(versions(section('previous'))).toEqual(['0.9.0'])
    expect(section('previous').querySelector('[aria-expanded]').getAttribute('aria-expanded')).toBe('false')
    await vi.waitFor(() => expect(localStorage.getItem(LAST_SEEN_KEY)).toBe(APP_VERSION))
  })

  it('opens the previous releases when nothing is new', async () => {
    mountDialog()
    await vi.waitFor(() => expect(versions(section('previous'))).toEqual(['1.0.0', '0.9.0']))
    expect(section('previous').querySelector('[aria-expanded]').getAttribute('aria-expanded')).toBe('true')
    expect(section('fresh')).toBeNull()
  })

  it('shows the previous releases five at a time', async () => {
    mountDialog(many(7))
    await vi.waitFor(() => expect(versions(section('previous'))).toHaveLength(5))
    inBody('whats-new-more')[0].click()
    await vi.waitFor(() => expect(versions(section('previous'))).toHaveLength(7))
    expect(inBody('whats-new-more')).toHaveLength(0)
  })

  it('shows waiting entries first, as the release they will make', async () => {
    mount(WhatsNewDialog, {
      props: { modelValue: true, list: LIST, entries: [{ bump: 'minor', changes: [{ type: 'fixed', description: 'A fix.' }, { type: 'added', description: 'A thing.' }] }] },
      attachTo: document.body,
      global: { plugins: plugins() }
    })
    await vi.waitFor(() => expect(inBody('whats-new-unreleased')).toHaveLength(1))
    const first = inBody('whats-new-release')[0]
    expect(first.textContent).toContain('Unreleased')
    expect([...first.querySelectorAll('[data-test="whats-new-change"]')].map((c) => c.textContent.trim())).toEqual(['A thing.', 'A fix.'])
  })

  it('shows dates and inline Markdown (safeMarkdown, tested on its own, sanitises it)', async () => {
    mountDialog()
    await vi.waitFor(() => expect(inBody('whats-new-change')).toHaveLength(3))
    expect(inBody('whats-new-change')[0].querySelector('strong').textContent).toBe('their words')
    expect(inBody('whats-new-date')[0].textContent).toBe('December 18, 2026')
  })

  it('sets waiting entries apart from the releases new since the last update', async () => {
    localStorage.setItem(LAST_SEEN_KEY, '0.9.0')
    mount(WhatsNewDialog, {
      props: { modelValue: true, list: LIST, entries: [{ changes: [{ type: 'fixed', description: 'A fix.' }] }] },
      attachTo: document.body,
      global: { plugins: plugins() }
    })
    await vi.waitFor(() => expect(section('fresh')).not.toBeNull())
    expect(section('fresh').querySelector('.q-separator')).not.toBeNull()
  })

  it('opens the previous releases when asked', async () => {
    localStorage.setItem(LAST_SEEN_KEY, '0.9.0')
    mountDialog()
    await vi.waitFor(() => expect(section('previous')).not.toBeNull())
    const toggle = section('previous').querySelector('[aria-expanded]')
    toggle.click()
    await vi.waitFor(() => expect(toggle.getAttribute('aria-expanded')).toBe('true'))
  })

  it('shows a change of a type it does not know as changed, and a date it cannot read as written', async () => {
    const wrapper = mountDialog([{ version: '1.0.0', date: 'soon', changes: [{ type: 'other', description: 'Odd.' }] }])
    await vi.waitFor(() => expect(inBody('whats-new-change')).toHaveLength(1))
    expect(inBody('whats-new-date')[0].textContent).toBe('soon')
    const icon = inBody('whats-new-change')[0].querySelector('.q-icon')
    expect(icon.getAttribute('aria-label')).toBe('Changed')
    wrapper.findComponent(QTooltip).vm.show()
    await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')?.textContent).toBe('Changed'))
  })

  it('says when there are no releases yet', async () => {
    mountDialog([])
    await vi.waitFor(() => expect(inBody('whats-new-empty')).toHaveLength(1))
  })

  it('reads the app\'s own changelog by default, under its version', async () => {
    mount(WhatsNewDialog, { props: { modelValue: true }, attachTo: document.body, global: { plugins: plugins() } })
    await vi.waitFor(() => expect(inBody('whats-new')).toHaveLength(1))
    expect(inBody('whats-new-version')[0].textContent).toContain(APP_VERSION)
  })

  it('sets from its footer whether it opens after an update', async () => {
    mountDialog()
    await vi.waitFor(() => expect(inBody('whats-new-after-update')).toHaveLength(1))
    const settings = useSettingsStore()
    expect(settings.whatsNewAfterUpdate).toBe(true)
    inBody('whats-new-after-update')[0].click()
    await vi.waitFor(() => expect(settings.whatsNewAfterUpdate).toBe(false))
  })

  it('closes from its footer', async () => {
    const wrapper = mountDialog()
    await vi.waitFor(() => expect(inBody('whats-new-close')).toHaveLength(1))
    inBody('whats-new-close')[0].click()
    await vi.waitFor(() => expect(wrapper.emitted('update:modelValue')).toEqual([[false]]))
  })
})
