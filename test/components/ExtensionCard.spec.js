import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { QBtn } from 'quasar'
import ICONS from 'src/icons.js'
import ExtensionCard, { browserFamily, offerFor } from 'src/components/ExtensionCard.vue'

installQuasarPlugin()
beforeEach(() => atNodeOrigin())
afterEach(() => {
  vi.unstubAllGlobals()
  resetApp()
})

const t = (key, values) => (values ? `${key} ${JSON.stringify(values)}` : key)
const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0'
const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'
const unsigned = {
  version: '1.0.0',
  chrome: { store_url: null, zip: 'jot-chrome-1.0.0.zip' },
  firefox: { store_url: null, xpi: null, zip: 'jot-firefox-1.0.0.zip' }
}

async function mountCard (userAgent, extension = unsigned) {
  vi.stubGlobal('navigator', { userAgent })
  rhizome.state.extension = extension
  const wrapper = mount(ExtensionCard, { global: { plugins: plugins() } })
  await vi.waitFor(async () => {
    await flushPromises()
    if (extension) expect(wrapper.find('[data-test="extension-card"]').exists()).toBe(true)
  })
  return wrapper
}

describe('browserFamily', () => {
  it('tells desktop Firefox from Chromium browsers, and leaves phones out', () => {
    expect(browserFamily({ userAgent: FIREFOX })).toBe('firefox')
    expect(browserFamily({ userAgent: CHROME })).toBe('chrome')
    expect(browserFamily({ userAgent: 'x', userAgentData: { brands: [{ brand: 'Chromium' }] } })).toBe('chrome')
    expect(browserFamily({ userAgent: `${CHROME} Mobile Android` })).toBeNull()
    expect(browserFamily({ userAgent: 'Safari/605.1.15' })).toBeNull()
    expect(browserFamily({})).toBeNull()
    expect(browserFamily(null)).toBeNull()
  })
})

describe('offerFor', () => {
  it('prefers a store listing, then a signed add-on, then the package with steps', () => {
    expect(offerFor('chrome', { chrome: { store_url: 'https://store/jot', zip: 'c.zip' } }, t))
      .toMatchObject({ store: true, href: 'https://store/jot', target: '_blank' })
    const xpi = offerFor('firefox', { firefox: { xpi: 'f.xpi', zip: 'f.zip' } }, t)
    expect(xpi).toMatchObject({ href: '/extension/f.xpi' })
    expect(xpi).not.toHaveProperty('download')
    const zip = offerFor('chrome', unsigned, t)
    expect(zip).toMatchObject({ href: '/extension/jot-chrome-1.0.0.zip', download: 'jot-chrome-1.0.0.zip' })
    expect(zip.steps).toHaveLength(3)
    expect(offerFor('chrome', null, t)).toBeNull()
    // Published without a package, there is nothing to offer.
    expect(offerFor('chrome', { chrome: { store_url: null } }, t)).toBeNull()
  })
})

describe('ExtensionCard', () => {
  it("offers Chrome's package with its steps, and Firefox's by a link", async () => {
    const wrapper = await mountCard(CHROME)
    const install = wrapper.find('[data-test="extension-install"]')
    expect(install.text()).toBe('Download for Chrome')
    expect(install.attributes('href')).toBe('/extension/jot-chrome-1.0.0.zip')
    expect(wrapper.findAll('[data-test="extension-steps"] li')).toHaveLength(3)
    expect(wrapper.find('[data-test="extension-other-firefox"]').attributes('href')).toBe('/extension/jot-firefox-1.0.0.zip')
    expect(wrapper.text()).toContain('Version 1.0.0')
  })

  it('installs a signed Firefox add-on straight from its link', async () => {
    const wrapper = await mountCard(FIREFOX, { ...unsigned, firefox: { ...unsigned.firefox, xpi: 'jot-firefox-1.0.0.xpi' } })
    const install = wrapper.find('[data-test="extension-install"]')
    expect(install.text()).toBe('Add to Firefox')
    expect(install.attributes('href')).toBe('/extension/jot-firefox-1.0.0.xpi')
    expect(wrapper.find('[data-test="extension-steps"]').exists()).toBe(false)
  })

  it('says the extension is for desktop browsers on a phone', async () => {
    const wrapper = await mountCard(`${CHROME} Mobile Android`)
    expect(wrapper.find('[data-test="extension-desktop"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="extension-install"]').exists()).toBe(false)
  })

  it('stays hidden while nothing is published', async () => {
    const wrapper = await mountCard(CHROME, null)
    await flushPromises()
    expect(wrapper.find('[data-test="extension-card"]').exists()).toBe(false)
  })

  it('opens a store listing in a new tab', async () => {
    const wrapper = await mountCard(CHROME, { ...unsigned, chrome: { store_url: 'https://chromewebstore.test/jot', zip: 'jot-chrome-1.0.0.zip' } })
    const install = wrapper.find('[data-test="extension-install"]')
    expect(install.text()).toBe('Add to Chrome')
    expect(install.attributes('href')).toBe('https://chromewebstore.test/jot')
    expect(install.attributes('target')).toBe('_blank')
    expect(wrapper.findComponent(QBtn).props('icon')).toBe(ICONS.open_external)
    expect(wrapper.find('[data-test="extension-steps"]').exists()).toBe(false)
  })

  it('leaves out a browser published without a package', async () => {
    const wrapper = await mountCard(FIREFOX, { ...unsigned, chrome: { store_url: null } })
    expect(wrapper.find('[data-test="extension-install"]').text()).toBe('Download for Firefox')
    expect(wrapper.findComponent(QBtn).props('icon')).toBe(ICONS.export)
    expect(wrapper.find('[data-test="extension-other-chrome"]').exists()).toBe(false)
  })

  it('is hidden inside the extension itself, without asking for the release', async () => {
    vi.stubEnv('MODE', 'bex')
    const fetch = vi.spyOn(globalThis, 'fetch')
    vi.stubGlobal('navigator', { userAgent: CHROME })
    rhizome.state.extension = unsigned
    const wrapper = mount(ExtensionCard, { global: { plugins: plugins() } })
    await flushPromises()
    expect(fetch).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="extension-card"]').exists()).toBe(false)
  })
})
