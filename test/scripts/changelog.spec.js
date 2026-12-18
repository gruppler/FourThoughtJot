import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addRelease, bumpVersion, combineEntries, porcelainPaths, readEntries, validateEntry } from '../../scripts/changelog.mjs'

const change = (type = 'fixed', description = 'Something works now.') => ({ type, description })

describe('changelog entries', () => {
  it('normalizes a valid entry, with deploy steps as a list', () => {
    expect(validateEntry({ bump: ' Minor ', changes: [{ type: 'Added', description: ' New thing. ' }], deploy: 'Restart it.' }, 'a.json'))
      .toEqual({ name: 'a.json', bump: 'minor', changes: [{ type: 'added', description: 'New thing.' }], deploy: ['Restart it.'] })
  })

  it.each([
    [{ version: '1.0.0', bump: 'patch', changes: [change()] }, /a\.json: has a "version"/],
    [{ bump: 'patch', changes: [change()], extra: 1 }, /a\.json: unknown key\(s\): extra/],
    [{ bump: 'huge', changes: [change()] }, /a\.json: "bump" must be one of/],
    [{ bump: 'patch', changes: [] }, /a\.json: needs a non-empty "changes"/],
    [{ bump: 'patch', changes: [change('tweaked')] }, /a\.json: changes\[0\]\.type must be one of/],
    [{ bump: 'patch', changes: [change('fixed', '  ')] }, /a\.json: changes\[0\]\.description is required/],
    [{ bump: 'patch', changes: [change()], deploy: [''] }, /a\.json: deploy\[0\]/],
    [[], /a\.json: must be a JSON object/]
  ])('rejects a bad entry, naming the file (%#)', (raw, message) => {
    expect(() => validateEntry(raw, 'a.json')).toThrow(message)
  })

  it('bumps versions', () => {
    expect(bumpVersion('0.0.38', 'patch')).toBe('0.0.39')
    expect(bumpVersion('0.0.38', 'minor')).toBe('0.1.0')
    expect(bumpVersion('0.0.38', 'major')).toBe('1.0.0')
  })

  it('combines entries: the largest bump wins and changes run added, changed, fixed, removed', () => {
    const entries = [
      validateEntry({ bump: 'patch', changes: [change('fixed', 'F.'), change('removed', 'R.')] }, 'a.json'),
      validateEntry({ bump: 'minor', changes: [change('added', 'A.')], deploy: 'Do it.' }, 'b.json'),
      validateEntry({ bump: 'patch', changes: [change('changed', 'C.')] }, 'c.json')
    ]
    expect(combineEntries(entries, '0.0.38')).toEqual({
      version: '0.1.0',
      bump: 'minor',
      changes: [change('added', 'A.'), change('changed', 'C.'), change('fixed', 'F.'), change('removed', 'R.')],
      deploy: [{ entry: 'b.json', step: 'Do it.' }]
    })
    expect(combineEntries(entries, '0.0.38', '1.0.0').version).toBe('1.0.0')
    expect(() => combineEntries(entries, '0.0.38', '1.0')).toThrow(/Invalid version/)
    expect(() => combineEntries([], '0.0.38')).toThrow(/No changelog entries/)
  })

  it('adds a release first, replacing one with the same version', () => {
    const one = { version: '1.0.0', date: '2026-12-18', changes: [change()] }
    const two = { version: '1.0.1', date: '2026-12-19', changes: [change()] }
    expect(addRelease({ releases: [one] }, two).releases).toEqual([two, one])
    const redo = { ...two, changes: [change('added', 'Again.')] }
    expect(addRelease({ releases: [two, one] }, redo).releases).toEqual([redo, one])
    expect(addRelease({}, one).releases).toEqual([one])
  })

  describe('reading the folder', () => {
    let dir
    afterEach(() => dir && rmSync(dir, { recursive: true, force: true }))

    it('reads every .json entry, ignoring the README, and reports every bad file at once', async () => {
      dir = mkdtempSync(path.join(os.tmpdir(), 'jot-changelog-'))
      writeFileSync(path.join(dir, 'README.md'), '# notes')
      writeFileSync(path.join(dir, 'good.json'), JSON.stringify({ bump: 'patch', changes: [change()] }))
      expect((await readEntries(dir)).map((e) => e.name)).toEqual(['good.json'])

      writeFileSync(path.join(dir, 'broken.json'), '{ "bump": "patch", "changes": [{"type": "fixed", "description": "a "quote""}] }')
      writeFileSync(path.join(dir, 'bad.json'), JSON.stringify({ bump: 'nope', changes: [change()] }))
      await expect(readEntries(dir)).rejects.toThrow(/bad\.json: "bump"[\s\S]*broken\.json: not valid JSON/)
    })

    it('reads nothing from a missing folder', async () => {
      expect(await readEntries(path.join(os.tmpdir(), 'jot-changelog-missing-xyz'))).toEqual([])
    })
  })
})

describe('porcelainPaths', () => {
  it('keeps every path whole, an unstaged first change and a rename included', () => {
    const out = ' D changelog/unreleased/a.json\0 M package.json\0R  new.js\0old.js\0?? b c.txt\0'
    expect(porcelainPaths(out)).toEqual(['changelog/unreleased/a.json', 'package.json', 'new.js', 'b c.txt'])
    expect(porcelainPaths('')).toEqual([])
  })
})
