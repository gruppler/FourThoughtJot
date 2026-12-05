import { describe, expect, it } from 'vitest'
import { normalizeNodeUrl } from 'src/services/rhizome/node-url.js'

describe('normalizeNodeUrl', () => {
  it.each([
    ['node.example.com/path/', 'https://node.example.com'],
    ['http://127.0.0.1:4444/', 'http://127.0.0.1:4444'],
    [' HTTPS://A.b ', 'https://a.b'],
    ['https://Node.Example.com:443/x?y#z', 'https://node.example.com'],
    ['localhost:4444', 'https://localhost:4444'],
    ['ftp://x', null],
    ['javascript:alert(1)', null],
    ['', null],
    ['   ', null],
    ['http://', null],
    ['https://exa mple.com', null],
    [undefined, null],
    [null, null]
  ])('%j → %j', (input, expected) => {
    expect(normalizeNodeUrl(input)).toBe(expected)
  })
})
