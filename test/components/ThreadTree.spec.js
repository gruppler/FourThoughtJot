import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { mount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { atNodeOrigin, plugins, resetApp } from '../helpers/app.js'
import { buildTree } from 'src/stores/thread.js'
import ThreadTree from 'src/components/ThreadTree.vue'
import ThoughtCard from 'src/components/ThoughtCard.vue'
import threadTreeSource from 'src/components/ThreadTree.vue?raw'
import thoughtCardSource from 'src/components/ThoughtCard.vue?raw'
import { ruleBody } from '../helpers/css-source.js'

installQuasarPlugin()

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

const entry = (id, reply_to = null) => ({ id, reply_to, thought: `Thought ${id}.`, timestamp: `2026-12-01T0${id % 10}:00:00Z`, speaker_id: 's' })

/** A chain 1 ← 2 ← … ← n, plus 99 replying to 1. */
const chain = (n) => [...Array.from({ length: n }, (_, i) => entry(i + 1, i ? i : null)), entry(99, 1)]

function mountTree (props = {}, slots = {}) {
  return mount(ThreadTree, {
    props: { items: buildTree(chain(3)), ...props },
    slots,
    global: { plugins: plugins() }
  })
}

const nodes = (wrapper) => wrapper.findAll('[data-test="node"]')

describe('ThreadTree', () => {
  it('renders every node as a card, children after their parent', () => {
    const wrapper = mountTree()
    expect(wrapper.findAllComponents(ThoughtCard).map((c) => c.props('entry').id)).toEqual([1, 2, 3, 99])
    expect(nodes(wrapper).map((n) => n.attributes('data-depth'))).toEqual(['0', '1', '2', '1'])
  })

  it('counts the replies loaded under each card, keeping a higher count from the node', () => {
    const wrapper = mountTree()
    expect(wrapper.findAllComponents(ThoughtCard).map((c) => c.props('entry').reply_count)).toEqual([2, 1, 0, 0])
    const more = mountTree({ items: buildTree([{ ...entry(1), reply_count: 5 }, entry(2, 1)]) })
    expect(more.findAllComponents(ThoughtCard).map((c) => c.props('entry').reply_count)).toEqual([5, 0])
  })

  it('is one unwrapped column, however deep the replies go', () => {
    const wrapper = mountTree({ items: buildTree(chain(12)) })
    expect(wrapper.findAll('.thread-tree')).toHaveLength(1)
    expect(wrapper.find('.thread-tree').classes()).toContain('jot-stack')
    expect(nodes(wrapper).every((n) => n.attributes('style') === undefined)).toBe(true)
    // The space between cards is each card's own, for the line to fill.
    expect(ruleBody(threadTreeSource, /^\s*\.thread-tree(?= \{)/m)).toMatch(/gap:\s*0/)
  })

  it('joins a reply to the card above it, and names what any other answers', () => {
    // 1 ← 2 ← 3, then 99 answering 1 again.
    const wrapper = mountTree()
    expect(nodes(wrapper).map((n) => n.classes('thread-tree__node--joined'))).toEqual([false, true, true, false])
    expect(nodes(wrapper).map((n) => n.find('[data-test="answers"]').exists())).toEqual([false, false, false, true])
    expect(wrapper.find('[data-test="answers"]').text()).toContain('Thought 1.')
    expect(wrapper.find('[data-test="answers"]').attributes('aria-label')).toMatch(/^Replying to .+: Thought 1\.$/)
  })

  it('names nothing for a thought whose own parent is not here', () => {
    const wrapper = mountTree({ items: buildTree([entry(1), entry(5, 4)]) })
    expect(nodes(wrapper).some((n) => n.classes('thread-tree__node--joined'))).toBe(false)
    expect(wrapper.find('[data-test="answers"]').exists()).toBe(false)
  })

  it('shows the thought a strip names, without opening the card it is in', async () => {
    vi.useFakeTimers()
    try {
      const wrapper = mount(ThreadTree, { props: { items: buildTree(chain(3)) }, attachTo: document.body, global: { plugins: plugins() } })
      for (const event of ['click', 'keydown.enter', 'keydown.space']) {
        await wrapper.find('[data-test="answers"]').trigger(event)
        expect(nodes(wrapper).map((n) => n.classes('thread-tree__node--shown'))).toEqual([true, false, false, false])
        expect(document.activeElement).toBe(nodes(wrapper)[0].find('[data-test="open"]').element)
        vi.advanceTimersByTime(1200)
        await wrapper.vm.$nextTick()
        expect(wrapper.find('.thread-tree__node--shown').exists()).toBe(false)
      }
      expect(wrapper.findAllComponents(ThoughtCard).some((c) => c.emitted('open'))).toBe(false)
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('highlights the focus node, matching ids by string', () => {
    const wrapper = mountTree({ focusId: '2' })
    const focused = nodes(wrapper).filter((n) => n.classes('thread-tree__node--focus'))
    expect(focused).toHaveLength(1)
    expect(focused[0].attributes('aria-current')).toBe('true')
    expect(focused[0].text()).toContain('Thought 2.')
  })

  it('keeps the focused card\'s type edge, ringing it with an outline', () => {
    const items = buildTree([{ ...entry(1), type: 'statement' }, { ...entry(2, 1), type: 'question' }])
    const wrapper = mountTree({ items, focusId: 2 })
    const card = wrapper.find('.thread-tree__node--focus .thought-card')
    expect(card.classes()).toContain('thought-card--question')
    // Component CSS is not applied under test, so the rule is read from the source.
    const rule = ruleBody(threadTreeSource, /^\s*\.thread-tree__node--focus > :first-child/m)
    expect(rule).not.toBeNull()
    expect(rule).not.toMatch(/border/)
    expect(rule).not.toMatch(/--jot-primary-ink|--q-primary/)
  })

  it('frames the focused card in its type ink on the light theme and its type colour on the dark', () => {
    const light = ruleBody(threadTreeSource, /^\s*\.thread-tree__node--focus > :first-child/m)
    expect(light).not.toBeNull()
    expect(light).toMatch(/outline:\s*2px solid var\(--card-ink\)/)
    const dark = ruleBody(threadTreeSource, /\.body--dark \.thread-tree__node--focus > :first-child/)
    expect(dark).not.toBeNull()
    expect(dark).toMatch(/outline-color:\s*var\(--card-type\)/)
    expect(dark).not.toMatch(/--jot-primary-ink|--q-primary/)
  })

  it('frames the focused card in its own type colour, which the card class sets', () => {
    // ThoughtCard's `thought-card--<type>` class defines `--card-type` and draws its edge with it.
    const loop = ruleBody(thoughtCardSource, /\.thought-card--#\{\$name\}/)
    expect(loop).not.toBeNull()
    expect(loop).toMatch(/--card-type:\s*#\{\$value\}/)
    expect(loop).toMatch(/border-left-color:\s*var\(--card-type\)/)
    expect(thoughtCardSource).toMatch(/\$card-types:[^;]*"question": \$question[^;]*"secondary": \$secondary/)
  })

  it('highlights nothing without a focus', () => {
    const wrapper = mountTree()
    expect(wrapper.find('.thread-tree__node--focus').exists()).toBe(false)
  })

  it('passes the peer name and replyDisabled to every card', () => {
    const wrapper = mountTree({ peerName: 'Peer One', replyDisabled: true })
    expect(wrapper.findAllComponents(ThoughtCard).every((c) => c.props('peerName') === 'Peer One')).toBe(true)
    expect(wrapper.findAllComponents(ThoughtCard).every((c) => c.props('replyDisabled'))).toBe(true)
  })

  it('emits reply and vote from any depth', async () => {
    const wrapper = mountTree()
    const cards = wrapper.findAllComponents(ThoughtCard)
    cards[2].vm.$emit('reply', cards[2].props('entry'))
    cards[0].vm.$emit('vote', cards[0].props('entry'))
    expect(wrapper.emitted('reply')).toEqual([[expect.objectContaining({ id: 3 })]])
    expect(wrapper.emitted('vote')).toEqual([[expect.objectContaining({ id: 1 })]])
  })

  it('renders the below slot under each node with its entry and depth', () => {
    const wrapper = mountTree({}, {
      below: ({ entry, depth }) => h('span', { 'data-test': 'below' }, `${entry.id}@${depth}`)
    })
    expect(wrapper.findAll('[data-test="below"]').map((n) => n.text())).toEqual(['1@0', '2@1', '3@2', '99@1'])
  })

  it('shows a new card at once unless told how it enters', async () => {
    const el = document.createElement('div')
    const done = vi.fn()
    const enter = vi.fn()
    const wrapper = mountTree()
    wrapper.vm.onEnter(el, done)
    expect(done).toHaveBeenCalledTimes(1)
    await wrapper.setProps({ enter })
    wrapper.vm.onEnter(el, done)
    expect(enter).toHaveBeenCalledWith(el, done)
    expect(done).toHaveBeenCalledTimes(1)
  })
})
