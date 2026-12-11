import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const manifest = JSON.parse(readFileSync(resolve(process.cwd(), 'src-bex/manifest.json'), 'utf-8'))
const target = (name) => ({ ...manifest.all, ...manifest[name] })

describe.each(['chrome', 'firefox'])('%s manifest', (name) => {
  const m = target(name)

  it('asks for exactly the required permissions', () => {
    expect(m.permissions).toEqual(['storage', 'contextMenus', 'activeTab', 'scripting', 'declarativeNetRequestWithHostAccess'])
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
    expect(target('firefox').browser_specific_settings).toEqual({ gecko: { id: 'jot@fourthought.invalid' } })
    expect(target('chrome')).not.toHaveProperty('browser_specific_settings')
  })
})
