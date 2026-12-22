import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { QBtn, QTooltip } from 'quasar'
import { plugins, resetApp } from '../helpers/app.js'
import ICONS from 'src/icons.js'
import ExportButton from 'src/components/ExportButton.vue'

installQuasarPlugin()
enableAutoUnmount(afterEach)
afterEach(resetApp)

// Each download: the file's name and the text of its blob.
let downloads
let saved
beforeEach(() => {
  downloads = []
  const blobs = []
  saved = { create: URL.createObjectURL, revoke: URL.revokeObjectURL }
  URL.createObjectURL = (blob) => { blobs.push(blob); return 'blob:x' }
  URL.revokeObjectURL = () => {}
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
    downloads.push({ name: this.download, blob: blobs.at(-1) })
  })
})
afterEach(() => {
  URL.createObjectURL = saved.create
  URL.revokeObjectURL = saved.revoke
})

const entry = (id) => ({ id, thought: `Thought ${id}.`, type: 'statement', domain: 'cognicism', tier: 'local', verity: 0.5, valence: 0, references: [] })

function mountButton (props) {
  return mount(ExportButton, { props, attrs: { flat: true }, global: { plugins: plugins() } })
}

const button = (wrapper) => wrapper.find('[data-test="export"]')

/** The text of the button's tooltip, once shown. */
async function tooltip (wrapper) {
  wrapper.findComponent(QTooltip).vm.show()
  await vi.waitFor(() => expect(document.body.querySelector('.q-tooltip')).not.toBeNull())
  return document.body.querySelector('.q-tooltip').textContent
}

describe('ExportButton', () => {
  it('offers the download in its tooltip, under its own label when it has one', async () => {
    const plain = mountButton({ collect: async () => [] })
    expect(button(plain).attributes('aria-label')).toBe('Download as CSV')
    expect(await tooltip(plain)).toBe('Download as CSV')
    const named = mountButton({ collect: async () => [], label: 'Download this thread' })
    expect(button(named).attributes('aria-label')).toBe('Download this thread')
    // Attributes go to the button itself.
    expect(named.findComponent(QBtn).props('flat')).toBe(true)
  })

  it('writes a plain list of thoughts as CSV under its name, and counts them', async () => {
    const wrapper = mountButton({ collect: async () => [entry(1), entry(2)], name: 'river.csv' })
    await button(wrapper).trigger('click')
    await flushPromises()
    expect(downloads.map((d) => d.name)).toEqual(['river.csv'])
    const lines = (await downloads[0].blob.text()).trim().split('\r\n')
    expect(lines[0].startsWith('id,timestamp,thought,')).toBe(true)
    expect(lines.slice(1).map((line) => line.split(',')[0])).toEqual(['1', '2'])
    expect(wrapper.emitted('exported')).toEqual([[2]])
    expect(button(wrapper).attributes('aria-label')).toBe('Download as CSV')
  })

  it('saves the node\'s own CSV as it came, counting its rows', async () => {
    const csv = 'id,thought\r\n1,"One,\r\nstill one"\r\n2,Two\r\n'
    const wrapper = mountButton({ collect: async () => ({ csv }) })
    await button(wrapper).trigger('click')
    await flushPromises()
    expect(downloads.map((d) => d.name)).toEqual(['fourthoughts.csv'])
    expect(await downloads[0].blob.text()).toBe(csv)
    expect(wrapper.emitted('exported')).toEqual([[2]])
  })

  it('says when only the first thoughts were downloaded', async () => {
    const wrapper = mountButton({ collect: async () => ({ entries: [entry(1)], complete: false }) })
    await button(wrapper).trigger('click')
    await flushPromises()
    expect(wrapper.emitted('exported')).toEqual([[1]])
    expect(button(wrapper).attributes('aria-label')).toBe('Downloaded the first 10,000 thoughts. Narrow the filters to export the rest.')
    expect(await tooltip(wrapper)).toContain('Downloaded the first 10,000 thoughts.')
  })

  it('treats a complete set of thoughts as the whole download', async () => {
    const wrapper = mountButton({ collect: async () => ({ entries: [entry(1), entry(2), entry(3)], complete: true }) })
    await button(wrapper).trigger('click')
    await flushPromises()
    expect(wrapper.emitted('exported')).toEqual([[3]])
    expect(button(wrapper).attributes('aria-label')).toBe('Download as CSV')
  })

  it('turns red with the reason on failure, and pressing again retries', async () => {
    const collect = vi.fn()
      .mockRejectedValueOnce(new Error('node offline'))
      .mockResolvedValueOnce([entry(1)])
    const wrapper = mountButton({ collect, color: 'primary' })
    expect(wrapper.findComponent(QBtn).props('color')).toBe('primary')
    expect(wrapper.findComponent(QBtn).props('icon')).toBe(ICONS.export)
    await button(wrapper).trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(QBtn).props('color')).toBe('negative')
    expect(wrapper.findComponent(QBtn).props('icon')).toBe(ICONS.error)
    expect(button(wrapper).attributes('aria-label')).toBe('Could not export: node offline. Press to try again.')
    expect(await tooltip(wrapper)).toBe('Could not export: node offline. Press to try again.')
    expect(downloads).toEqual([])
    await button(wrapper).trigger('click')
    await flushPromises()
    expect(wrapper.findComponent(QBtn).props('color')).toBe('primary')
    expect(downloads).toHaveLength(1)
    expect(wrapper.emitted('exported')).toEqual([[1]])
  })

  it('names no reason it was not given', async () => {
    const wrapper = mountButton({ collect: () => Promise.reject(new Error('')) })
    await button(wrapper).trigger('click')
    await flushPromises()
    expect(button(wrapper).attributes('aria-label')).toBe('Could not export: Could not export. Press to try again.')
  })

  it('ignores presses while a download is being written', async () => {
    let release
    const collect = vi.fn(() => new Promise((resolve) => { release = resolve }))
    const wrapper = mountButton({ collect })
    await button(wrapper).trigger('click')
    expect(wrapper.findComponent(QBtn).props('loading')).toBe(true)
    wrapper.vm.run()
    expect(collect).toHaveBeenCalledTimes(1)
    release([entry(1)])
    await flushPromises()
    expect(wrapper.findComponent(QBtn).props('loading')).toBe(false)
    expect(downloads).toHaveLength(1)
  })
})
