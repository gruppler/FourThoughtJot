import { describe, expect, it } from 'vitest'
import { bumpVersion, firefoxManifest, parseEnv, plan, releaseManifest, stale, updatesManifest } from '../../deploy/extension.mjs'

describe('yarn extension', () => {
  it('reads KEY=value lines, skipping comments and dropping quotes', () => {
    expect(parseEnv('# note\nA=1\nexport B="two words"\n\nC=\'x\'\n  D = 4 ')).toEqual({ A: '1', B: 'two words', C: 'x', D: '4' })
  })

  it('bumps the version, or takes one given', () => {
    expect(bumpVersion('1.2.3', 'patch')).toBe('1.2.4')
    expect(bumpVersion('1.2.3', 'minor')).toBe('1.3.0')
    expect(bumpVersion('1.2.3', 'major')).toBe('2.0.0')
    expect(bumpVersion('1.2.3', '4.0.1')).toBe('4.0.1')
    expect(() => bumpVersion('1.2.3', 'huge')).toThrow(/--bump/)
  })

  it('publishes only where the credentials are, self-hosting an unlisted add-on', () => {
    expect(plan({})).toEqual({ firefox: false, channel: 'unlisted', updateUrl: null, chrome: false })
    expect(plan({ AMO_JWT_ISSUER: 'i', AMO_JWT_SECRET: 's', JOT_PUBLIC_URL: 'https://jot.example/' })).toMatchObject({
      firefox: true, updateUrl: 'https://jot.example/extension/updates.json'
    })
    expect(plan({ AMO_CHANNEL: 'listed', JOT_PUBLIC_URL: 'https://jot.example' }).updateUrl).toBeNull()
    expect(plan({ CWS_EXTENSION_ID: 'a', CWS_CLIENT_ID: 'b', CWS_CLIENT_SECRET: 'c', CWS_REFRESH_TOKEN: 'd' }).chrome).toBe(true)
    expect(() => plan({ AMO_CHANNEL: 'beta' })).toThrow(/AMO_CHANNEL/)
  })

  it("sets the add-on's id and update address in the built manifest", () => {
    const built = { name: 'Jot', browser_specific_settings: { gecko: { id: 'jot@fourthought.invalid' } } }
    expect(firefoxManifest(built, { updateUrl: 'https://jot.example/extension/updates.json' }).browser_specific_settings.gecko)
      .toEqual({ id: 'jot@fourthought.invalid', update_url: 'https://jot.example/extension/updates.json' })
    expect(firefoxManifest(built, { addonId: 'jot@example.org' }).browser_specific_settings.gecko).toEqual({ id: 'jot@example.org' })
  })

  it('describes the release for Settings, keeping store links already known', () => {
    expect(releaseManifest({ version: '1.0.0', env: {}, signedXpi: false })).toEqual({
      version: '1.0.0',
      chrome: { store_url: null, zip: 'jot-chrome-1.0.0.zip' },
      firefox: { store_url: null, xpi: null, zip: 'jot-firefox-1.0.0.zip' }
    })
    const previous = { chrome: { store_url: 'https://store/old' }, firefox: { store_url: 'https://amo/jot' } }
    const next = releaseManifest({ version: '1.0.1', env: { CWS_EXTENSION_ID: 'abc' }, signedXpi: true, previous })
    expect(next.chrome.store_url).toBe('https://chromewebstore.google.com/detail/abc')
    expect(next.firefox).toEqual({ store_url: 'https://amo/jot', xpi: 'jot-firefox-1.0.1.xpi', zip: 'jot-firefox-1.0.1.zip' })
  })

  it("writes Firefox's update manifest, and drops other releases' packages", () => {
    expect(updatesManifest({ addonId: 'jot@x', version: '1.0.1', xpiUrl: 'https://j/extension/jot-firefox-1.0.1.xpi' })).toEqual({
      addons: { 'jot@x': { updates: [{ version: '1.0.1', update_link: 'https://j/extension/jot-firefox-1.0.1.xpi' }] } }
    })
    expect(stale(['jot-chrome-1.0.0.zip', 'jot-chrome-1.0.1.zip', 'jot-firefox-1.0.0.xpi', 'extension.json', 'updates.json'], '1.0.1'))
      .toEqual(['jot-chrome-1.0.0.zip', 'jot-firefox-1.0.0.xpi'])
  })
})
