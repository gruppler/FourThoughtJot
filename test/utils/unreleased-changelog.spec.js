import { describe, expect, it } from 'vitest'
import { bumpVersion, buildUnreleasedRelease } from 'src/utils/unreleased-changelog.js'

describe('unreleased changelog', () => {
  it('bumps versions', () => {
    expect(bumpVersion('1.2.3', 'patch')).toBe('1.2.4')
    expect(bumpVersion('1.2.3', 'minor')).toBe('1.3.0')
    expect(bumpVersion('1.2.3', 'major')).toBe('2.0.0')
  })

  it('makes one release from the entries, as collect will', () => {
    const release = buildUnreleasedRelease([
      { bump: 'patch', changes: [{ type: 'fixed', description: 'One.' }, { type: 'removed', description: 'Two.' }] },
      { bump: 'minor', changes: [{ type: 'added', description: 'Three.' }, { type: 'fixed', description: 'Four.' }] }
    ], '1.0.0')
    expect(release).toEqual({
      version: '1.1.0',
      bump: 'minor',
      unreleased: true,
      changes: [
        { type: 'added', description: 'Three.' },
        { type: 'fixed', description: 'One.' },
        { type: 'fixed', description: 'Four.' },
        { type: 'removed', description: 'Two.' }
      ]
    })
  })

  it('is null when nothing waits', () => {
    expect(buildUnreleasedRelease([], '1.0.0')).toBeNull()
    expect(buildUnreleasedRelease([{ bump: 'patch', changes: [] }], '1.0.0')).toBeNull()
  })
})
