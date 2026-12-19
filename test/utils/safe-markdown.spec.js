// @vitest-environment jsdom
// DOMPurify does not sanitise under happy-dom (it keeps <script> and drops
// <p>), so these run in jsdom, as close to a browser as the suite gets.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { safeMarkdown, thoughtRoute } from 'src/utils/safe-markdown.js'

describe('safeMarkdown', () => {
  it('renders Markdown', () => {
    expect(safeMarkdown('**Bold** and `code`')).toBe('<p><strong>Bold</strong> and <code>code</code></p>\n')
  })

  it('strips scripts and handlers', () => {
    const html = safeMarkdown('<img src=x onerror="alert(1)"><script>alert(2)</script>')
    expect(html).not.toMatch(/onerror|script/)
  })

  it('opens outside links in a new tab', () => {
    expect(safeMarkdown('[site](https://example.com)')).toContain('target="_blank" rel="noopener noreferrer"')
  })

  it('routes FourThought links to their thread', () => {
    const html = safeMarkdown('Integrate [this thread](/fourthought?thought=42&node=peer-1).')
    expect(html).toContain('data-route="/t/42?peer=peer-1"')
    expect(html).not.toContain('target=')
  })

  it('renders nothing for a missing text', () => {
    expect(safeMarkdown(null)).toBe('')
  })
})

describe('safeMarkdown without a working sanitiser', () => {
  afterEach(() => {
    vi.doUnmock('dompurify')
    vi.resetModules()
  })

  it('shows the text as written, escaped, never as HTML', async () => {
    vi.resetModules()
    vi.doMock('dompurify', () => ({ default: () => ({ isSupported: false, addHook: () => {} }) }))
    const { safeMarkdown: unsupported } = await import('src/utils/safe-markdown.js')
    expect(unsupported('<b class="x">Tom & Jerry\'s</b>')).toBe('<p>&#60;b class=&#34;x&#34;&#62;Tom &#38; Jerry&#39;s&#60;/b&#62;</p>')
    expect(unsupported(undefined)).toBe('<p></p>')
  })
})

describe('thoughtRoute', () => {
  it.each([
    ['/fourthought?thought=7', '/t/7'],
    ['/fourthought?thought=a%20b&node=n', '/t/a%20b?peer=n'],
    ['/fourthought?thought=a79e9d01-c699-5c66-b1bf-d8cfa75eff7e%3A183', '/t/fourthought%3Astake%3Aa79e9d01-c699-5c66-b1bf-d8cfa75eff7e%3A183'],
    ['/fourthought?thought=a79e9d01-c699-5c66-b1bf-d8cfa75eff7e&node=n', '/t/fourthought%3Astake%3Aa79e9d01-c699-5c66-b1bf-d8cfa75eff7e?peer=n'],
    ['/fourthought?thought=fourthought%3Astake%3Aa79e9d01-c699-5c66-b1bf-d8cfa75eff7e%3A9', '/t/fourthought%3Astake%3Aa79e9d01-c699-5c66-b1bf-d8cfa75eff7e%3A9'],
    ['/fourthought?thought=a79e9d01%3A183', '/t/a79e9d01%3A183'],
    ['/fourthought', null],
    ['/iris?thought=7', null],
    ['https://other.example/fourthought?thought=7', null],
    ['http://[not a host', null]
  ])('%s → %s', (href, route) => {
    expect(thoughtRoute(href)).toBe(route)
  })
})
