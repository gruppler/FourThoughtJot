import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { useMentionableStore } from 'src/stores/mentionable.js'
import { useMentionPicker } from 'src/composables/mention-picker.js'

const ABBY = { node_id: 'peer-1', speaker_id: 'src-abby', name: 'Abby' }
const ALBERT = { node_id: 'peer-1', speaker_id: 'src-albert', name: 'Albert' }
const CAROL = { node_id: 'peer-1', speaker_id: 'src-carol', name: 'Carol' }

let textarea
// A thought field holding `value`, with the caret at `caret` (its end by default).
function type (value, caret = value.length, end = caret) {
  textarea.value = value
  textarea.setSelectionRange(caret, end)
}
const key = (name, extra = {}) => ({ key: name, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...extra })

function picker (options = {}) {
  const pick = vi.fn((mention, text) => { textarea.value = text })
  const field = () => textarea
  const text = () => textarea.value
  return { pick, ...useMentionPicker({ field, text, pick, ...options }) }
}

beforeEach(async () => {
  atNodeOrigin()
  rhizome.state.accessibleSpeakers = {
    nodes: [{ node_id: 'peer-1', name: 'Peer One' }],
    speakers: [
      { source_node_id: 'peer-1', source_id: 'src-carol', username: 'Carol' },
      { source_node_id: 'peer-1', source_id: 'src-abby', username: 'Abby' },
      { source_node_id: 'peer-1', source_id: 'src-albert', username: 'Albert' }
    ]
  }
  rhizome.signIn('alice')
  await useSessionStore().init()
  textarea = document.createElement('textarea')
  document.body.append(textarea)
})
afterEach(async () => {
  textarea.remove()
  await resetApp()
})

describe('useMentionPicker', () => {
  it('opens while @name is typed, listing the speakers it matches', async () => {
    const { open, options, loading, update } = picker()
    expect(options.value).toEqual([])
    type('Ask (@a')
    update()
    expect(open.value).toBe(true)
    expect(loading.value).toBe(true)
    await vi.waitFor(() => expect(loading.value).toBe(false))
    // Names that start with it first, then those that contain it.
    expect(options.value.map((s) => s.name)).toEqual(['Abby', 'Albert', 'Carol'])
    type('Ask (@a there')
    update()
    expect(open.value).toBe(false)
  })

  it('stays shut where no @name is typed, text is selected, or the node takes no mentions', async () => {
    let takes = true
    const { open, update } = picker({ enabled: () => takes })
    type('Ask @Ab now', 7)
    update()
    expect(open.value).toBe(true)
    type('Ask @Ab now', 5, 7)
    update()
    expect(open.value).toBe(false)
    type('mail@Ab')
    update()
    expect(open.value).toBe(false)
    takes = false
    type('Ask @Ab')
    update()
    expect(open.value).toBe(false)
  })

  it('stays shut without a field, and reads a missing thought as empty', () => {
    const none = useMentionPicker({ field: () => null, text: () => '@a', pick: vi.fn() })
    none.update()
    expect(none.open.value).toBe(false)
    const empty = useMentionPicker({ field: () => textarea, text: () => null, pick: vi.fn() })
    type('')
    empty.update()
    expect(empty.open.value).toBe(false)
  })

  it('moves through the choices with the arrow keys, round the ends', async () => {
    const { active, update, keydown } = picker()
    type('@a')
    update()
    await vi.waitFor(() => expect(useMentionableStore().loaded).toBe(true))
    const down = key('ArrowDown')
    expect(keydown(down)).toBe(true)
    expect(down.preventDefault).toHaveBeenCalled()
    expect(down.stopPropagation).toHaveBeenCalled()
    expect(active.value).toBe(1)
    keydown(key('ArrowDown'))
    keydown(key('ArrowDown'))
    expect(active.value).toBe(0)
    keydown(key('ArrowUp'))
    expect(active.value).toBe(2)
    // Typing on with the same name keeps the choice; a new name starts again at the top.
    update()
    expect(active.value).toBe(2)
    type('@al')
    update()
    expect(active.value).toBe(0)
  })

  it('puts the chosen speaker in with Enter, the caret after the name and one space', async () => {
    const { open, update, keydown, pick } = picker()
    type('Ask @a please', 6)
    update()
    await vi.waitFor(() => expect(useMentionableStore().loaded).toBe(true))
    keydown(key('ArrowDown'))
    expect(keydown(key('Enter'))).toBe(true)
    expect(open.value).toBe(false)
    expect(pick).toHaveBeenCalledWith(ALBERT, 'Ask @Albert please')
    await vi.waitFor(() => expect(textarea.selectionStart).toBe(12))
    expect(textarea.selectionEnd).toBe(12)
    expect(document.activeElement).toBe(textarea)
  })

  it('picks with Tab, but leaves Ctrl+Enter, Cmd+Enter and other keys to the field', async () => {
    const { update, keydown, pick } = picker()
    type('@c')
    update()
    await vi.waitFor(() => expect(useMentionableStore().loaded).toBe(true))
    expect(keydown(key('Enter', { ctrlKey: true }))).toBe(false)
    expect(keydown(key('Enter', { metaKey: true }))).toBe(false)
    expect(keydown(key('x'))).toBe(false)
    expect(pick).not.toHaveBeenCalled()
    expect(keydown(key('Tab'))).toBe(true)
    expect(pick).toHaveBeenCalledWith(CAROL, '@Carol ')
  })

  it('closes with Escape, whether it shows choices or is still loading', async () => {
    const { open, update, keydown } = picker()
    type('@')
    update()
    // Still loading: no choices yet.
    const early = key('Escape')
    expect(keydown(early)).toBe(true)
    expect(early.preventDefault).toHaveBeenCalled()
    expect(open.value).toBe(false)
    await vi.waitFor(() => expect(useMentionableStore().loaded).toBe(true))
    update()
    expect(open.value).toBe(true)
    expect(keydown(key('Escape'))).toBe(true)
    expect(open.value).toBe(false)
    expect(keydown(key('Escape'))).toBe(false)
  })

  it('takes no keys but Escape while it shows no choices', () => {
    const { open, update, keydown } = picker()
    type('@a')
    update()
    expect(open.value).toBe(true)
    expect(keydown(key('Enter'))).toBe(false)
    expect(open.value).toBe(true)
  })

  it('shuts when no speaker matches, unless reading them failed', async () => {
    const { open, failed, update } = picker()
    const speakers = useMentionableStore()
    await speakers.load()
    type('@zed')
    update()
    expect(open.value).toBe(false)
    vi.spyOn(speakers, 'load').mockRejectedValue(new Error('offline'))
    update()
    await vi.waitFor(() => expect(failed.value).toBe(true))
    expect(open.value).toBe(true)
  })

  it('puts the speaker in for the rest of the thought once the field is gone', async () => {
    let current = textarea
    const pick = vi.fn()
    const { update, choose } = useMentionPicker({ field: () => current, text: () => textarea.value, pick })
    type('Hi @ab')
    update()
    current = null
    await choose({ ...ABBY, key: 'peer-1\nsrc-abby', nodeName: 'Peer One', local: false })
    expect(pick).toHaveBeenCalledWith(ABBY, 'Hi @Abby ')
  })

  it('reads a missing thought as empty when choosing', async () => {
    const pick = vi.fn()
    const { choose } = useMentionPicker({ field: () => null, text: () => undefined, pick })
    await choose(ABBY)
    expect(pick).toHaveBeenCalledWith(ABBY, '@Abby ')
  })
})
