import { afterEach, describe, expect, it, vi } from 'vitest'
import { COLUMNS, countRows, csvName, downloadCsv, toCsv } from 'src/utils/export-csv.js'

describe('toCsv', () => {
  it('writes Rhizome\'s export header and columns', () => {
    const csv = toCsv([{
      id: 7, timestamp: '2026-12-01T10:00:00', thought: 'The river is rising.', type: 'statement', domain: 'general',
      verity: 0.8, valence: -0.2, tier: 'local', reply_to: null, references: [3, 4], speaker_id: 'spk-alice', username: 'alice', interface: 'jot'
    }])
    expect(csv.split('\r\n')[0]).toBe('id,timestamp,thought,type,domain,verity,valence,tier,reply_to,references,speaker_id,username,interface')
    expect(csv.split('\r\n')[1]).toBe('7,2026-12-01T10:00:00,The river is rising.,statement,general,0.8,-0.2,local,,"[3,4]",spk-alice,alice,jot')
    expect(COLUMNS).toHaveLength(13)
  })

  it('quotes commas, quotes and line breaks', () => {
    const line = toCsv([{ id: 1, thought: 'Yes, "really"\nso' }]).split('\r\n').slice(1).join('\r\n')
    expect(line.startsWith('1,,"Yes, ""really""\nso",')).toBe(true)
  })

  it('keeps a peer thought\'s portable id and local name', () => {
    const line = toCsv([{ id: 'x', stake_id: 'fourthought:stake:abc:2', remote: true, local_username: 'Carol' }]).split('\r\n')[1]
    expect(line.startsWith('fourthought:stake:abc:2,')).toBe(true)
    expect(line).toContain(',Carol,')
  })

  it('falls back to the local id of a peer thought with no portable id', () => {
    const line = toCsv([{ id: 'x', remote: true, username: 'carol' }]).split('\r\n')[1]
    expect(line.startsWith('x,')).toBe(true)
    expect(line).toContain(',carol,')
  })
})

describe('downloadCsv', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('saves the text as a file through a link it then takes away', async () => {
    vi.useFakeTimers()
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:csv')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    let clicked = null
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function () {
      clicked = { href: this.href, download: this.download, attached: this.isConnected }
    })
    downloadCsv('fourthoughts.csv', 'id\r\n')
    expect(await create.mock.calls[0][0].text()).toBe('id\r\n')
    expect(clicked).toEqual({ href: 'blob:csv', download: 'fourthoughts.csv', attached: true })
    expect(document.querySelector('a[download]')).toBeNull()
    expect(revoke).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(0)
    expect(revoke).toHaveBeenCalledWith('blob:csv')
  })
})

describe('csvName', () => {
  it('names the file from its filters', () => {
    expect(csvName('fourthoughts', '', 'question', 'Flood risk?')).toBe('fourthoughts-question-flood-risk.csv')
    expect(csvName()).toBe('fourthoughts.csv')
  })
})

describe('countRows', () => {
  it('counts the rows after the header, line breaks in quoted cells included', () => {
    expect(countRows('')).toBe(0)
    expect(countRows('id,thought\r\n')).toBe(0)
    expect(countRows('id,thought\r\n1,"a\r\nb"\r\n2,c\r\n')).toBe(2)
    expect(countRows('id,thought\n1,"say ""hi""\n"\n2,c')).toBe(2)
    expect(countRows('id,thought\r\n\r\n1,a\r\n\r\n')).toBe(1)
  })
})
