// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (path) => readFileSync(join(ROOT, path), 'utf8')
const APP = read('src/css/app.scss')
const rule = (selector) => APP.match(new RegExp(`(?:^|\\n)${selector}[^{]*\\{([^}]*)\\}`))?.[1] ?? ''

describe('text selection', () => {
  it('turns selection off for the interface', () => {
    expect(rule('body')).toMatch(/(^|\s)user-select: none/)
    expect(rule('body')).toMatch(/-webkit-user-select: none/)
  })

  it('lets copyable text and fields be selected', () => {
    const block = APP.match(/\.jot-selectable,[^{]*\{[^}]*\}/)[0]
    for (const selector of ['.jot-selectable *', 'input', 'textarea', '[contenteditable="true"]']) {
      expect(block).toContain(selector)
    }
    expect(block).toMatch(/(^|\s)user-select: text/)
  })

  it.each([
    ['src/components/ThoughtCard.vue', 'data-test="thought" class="thought-card__text jot-selectable"'],
    ['src/components/ChatConversation.vue', 'chat-page__markdown jot-selectable'],
    ['src/components/ChatConversation.vue', 'chat-page__text jot-selectable'],
    ['src/components/ChatText.vue', 'chat-text jot-selectable'],
    ['src/components/ThoughtStrip.vue', 'thought-strip__text jot-selectable'],
    ['src/pages/SettingsPage.vue', '<span class="jot-selectable">{{ session.nodeUrl }}</span>'],
    ['src/pages/FeedPage.vue', '<div class="jot-selectable">{{ feed.error.message }}</div>'],
    ['src/components/LoginForm.vue', 'text-negative jot-selectable']
  ])('%s keeps %s selectable', (file, snippet) => {
    expect(read(file)).toContain(snippet)
  })
})

describe('scrollbars', () => {
  it('styles the page and every panel alike', () => {
    const css = read('src/css/app.scss')
    expect(css).toMatch(/html,\s*body,\s*\* \{\s*scrollbar-width: thin;/)
    expect(css).toContain('::-webkit-scrollbar-thumb')
  })
})
