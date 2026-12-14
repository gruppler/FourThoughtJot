// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const APP = readFileSync(join(ROOT, 'src/css/app.scss'), 'utf8')

describe('page background', () => {
  it('textures the whole window, not only the page container', () => {
    const body = APP.match(/\nbody\.body--light,\s*body\.body--dark\s*\{([^}]*)\}/)?.[1]
    expect(body).toMatch(/background:\s*var\(--jot-page-background\)/)
    expect(APP).toMatch(/\.q-page-container\s*\{\s*background:\s*var\(--jot-page-background\)/)
  })
})
