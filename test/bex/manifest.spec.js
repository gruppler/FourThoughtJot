import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'src-bex/manifest.json'), 'utf-8'))
// As Quasar merges them (webpack-merge): a target's arrays add to the shared ones.
const target = (name) => ({
  ...manifest.all,
  ...manifest[name],
  permissions: [...manifest.all.permissions, ...(manifest[name].permissions ?? [])]
})
const SHARED = ['storage', 'contextMenus', 'activeTab', 'scripting', 'declarativeNetRequestWithHostAccess']

describe.each(['chrome', 'firefox'])('%s manifest', (name) => {
  const m = target(name)

  it('asks for exactly the required permissions', () => {
    // Chrome's side panel needs a permission; Firefox's sidebar does not.
    expect(m.permissions).toEqual(name === 'chrome' ? [...SHARED, 'sidePanel'] : SHARED)
    expect(m.optional_host_permissions).toEqual(['https://*/*', 'http://*/*'])
  })

  it('has no content scripts, fixed host permissions or web accessible resources', () => {
    expect(m).not.toHaveProperty('content_scripts')
    expect(m).not.toHaveProperty('host_permissions')
    expect(m).not.toHaveProperty('web_accessible_resources')
  })

  // Quasar builds the pages into `www/` beside `manifest.json`.
  it('keeps the popup, options page and icons', () => {
    expect(m.manifest_version).toBe(3)
    expect(m.action.default_popup).toBe('www/index.html#/popup')
    expect(m.options_ui.page).toBe('www/index.html#/options')
    expect(Object.keys(m.icons)).toEqual(['16', '48', '128'])
  })
})

describe('background entry', () => {
  it('names background.js for both targets', () => {
    expect(target('chrome').background).toEqual({ service_worker: 'background.js' })
    expect(target('firefox').background).toEqual({ scripts: ['background.js'] })
  })

  it('gives Firefox an add-on id', () => {
    expect(target('firefox').browser_specific_settings).toEqual({
      gecko: {
        id: 'jot@fourthought.invalid',
        // AMO requires the declaration for new add-ons; Firefox reads it from 140.
        strict_min_version: '140.0',
        data_collection_permissions: { required: ['authenticationInfo', 'websiteContent', 'browsingActivity'] }
      },
      gecko_android: { strict_min_version: '142.0' }
    })
    expect(target('chrome')).not.toHaveProperty('browser_specific_settings')
  })
})

describe('side panel', () => {
  it("opens the app's feed in Chrome's side panel and Firefox's sidebar", () => {
    expect(target('chrome').side_panel).toEqual({ default_path: 'www/index.html#/' })
    expect(target('chrome')).not.toHaveProperty('sidebar_action')
    expect(target('firefox').sidebar_action).toMatchObject({ default_panel: 'www/index.html#/', open_at_install: false })
    expect(target('firefox')).not.toHaveProperty('side_panel')
  })
})
