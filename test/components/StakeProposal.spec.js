import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { installQuasarPlugin } from '@quasar/quasar-app-extension-testing-unit-vitest'
import { HttpResponse } from 'msw'
import { server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, plugins, resetApp } from '../helpers/app.js'
import { iconPath } from '../helpers/icon.js'
import ICONS from 'src/icons.js'
import { TYPE_HEX } from 'src/utils/type-color.js'
import { useSessionStore } from 'src/stores/session.js'
import { useChatStore } from 'src/stores/chat.js'
import StakeProposal from 'src/components/StakeProposal.vue'

installQuasarPlugin()

beforeEach(() => {
  atNodeOrigin()
  vi.stubGlobal('WebSocket', undefined)
  rhizome.state.features = ['stake_confirmation']
})
enableAutoUnmount(afterEach)
afterEach(async () => {
  vi.unstubAllGlobals()
  // Edits kept for a proposal left waiting would open the next test's editor.
  localStorage.clear()
  await resetApp()
})

const proposal = (fields = {}) => ({
  id: 'p1', owner: 'spk-alice', status: 'pending', author: 'agent', run_id: 'run1',
  thought: 'The river will crest on Friday.', type: 'prediction', domain: 'research', tier: 'local',
  verity: 0.7, valence: -0.2, reply_to: null, references: [], ...fields
})

/** Signs alice in and reads the proposals waiting on the fake node. */
async function signedIn (...waiting) {
  rhizome.state.proposals.push(...waiting)
  rhizome.signIn('alice')
  await useSessionStore().init()
  const chat = useChatStore()
  await chat.loadProposals()
  const router = memoryRouter([
    { path: '/chat', component: { render: () => null } },
    { path: '/t/:id', component: { render: () => h('div', 'thread') } }
  ])
  await router.push('/chat')
  return { chat, router }
}

const mountOne = (chat, router, id = 'p1') =>
  mount(StakeProposal, { props: { proposal: chat.proposals.find((p) => p.id === id) }, global: { plugins: plugins(router) } })

async function mountProposal (fields = {}, ...others) {
  const { chat, router } = await signedIn(proposal(fields), ...others)
  const wrapper = mountOne(chat, router)
  await flushPromises()
  return { wrapper, chat, router }
}

const find = (wrapper, name) => wrapper.find(`[data-test="${name}"]`)
const findAll = (wrapper, name) => wrapper.findAll(`[data-test="${name}"]`)
const heading = (wrapper) => find(wrapper, 'proposal-heading').text()
/** The left edge colour a type gives, as the browser writes it back. */
function edgeOf (type) {
  const probe = document.createElement('div')
  probe.style.borderLeftColor = TYPE_HEX[type] ?? 'rgba(127, 127, 127, 0.5)'
  return probe.style.borderLeftColor
}
const fill = (wrapper, name) => find(wrapper, name).find('.score-meter__fill').attributes('style')

/** The bodies POSTed to decide on proposals, in order. */
function decisions () {
  const seen = []
  server.events.on('request:start', async ({ request }) => {
    if (request.method === 'POST' && new URL(request.url).pathname.startsWith('/api/chat/proposals/')) seen.push(await request.clone().json())
  })
  return seen
}

/** The thoughts read for their words, by id. */
function referenceReads () {
  const seen = []
  server.events.on('request:start', ({ request }) => {
    const url = new URL(request.url)
    if (url.pathname === '/api/fourthought/reference') seen.push(url.searchParams.get('id'))
  })
  return seen
}

describe('StakeProposal', () => {
  it('shows what Iris proposes, in its type\'s colour, with its scores', async () => {
    const { wrapper } = await mountProposal()
    expect(heading(wrapper)).toBe('Iris proposes · Prediction · Research · Local')
    expect(find(wrapper, 'proposal').attributes('aria-label')).toBe('Iris proposes · Prediction · Research · Local')
    expect(find(wrapper, 'proposal-thought').text()).toBe('The river will crest on Friday.')
    expect(iconPath(wrapper.find('.q-icon'))).toBe(ICONS.prediction)
    expect(find(wrapper, 'proposal').element.style.borderLeftColor).toBe(edgeOf('prediction'))
    expect(find(wrapper, 'proposal-verity').attributes('aria-label')).toBe('Verity 70%')
    expect(fill(wrapper, 'proposal-verity')).toContain('width: 70%')
    expect(find(wrapper, 'proposal-valence').attributes('aria-label')).toBe('Valence -0.20')
    expect(fill(wrapper, 'proposal-valence')).toContain('width: 40%')
    expect(find(wrapper, 'proposal-edit').text()).toBe('Edit')
    expect(find(wrapper, 'proposal-private').exists()).toBe(false)
    expect(find(wrapper, 'proposal-replies-to').exists()).toBe(false)
    expect(find(wrapper, 'proposal-references').exists()).toBe(false)
    expect(find(wrapper, 'proposal-waits').exists()).toBe(false)
  })

  it('says when it would be staked as the speaker, and marks a question as having no verity', async () => {
    const { wrapper } = await mountProposal({ author: 'speaker', type: 'question', domain: '', valence: 0.4 })
    expect(heading(wrapper)).toBe('Iris proposes, as you · Question · Local')
    expect(find(wrapper, 'proposal-verity').attributes('aria-label')).toBe('Questions have no verity')
    expect(fill(wrapper, 'proposal-verity')).toContain('width: 0%')
    expect(find(wrapper, 'proposal-verity').find('.score-meter__track--striped').exists()).toBe(true)
    expect(find(wrapper, 'proposal-valence').attributes('aria-label')).toBe('Valence +0.40')
    expect(fill(wrapper, 'proposal-valence')).toContain('width: 70%')
  })

  it('is grey with a plain icon until it has a type, with middling scores where it has none', async () => {
    const { wrapper } = await mountProposal({ type: undefined, verity: 'high', valence: Number.NaN })
    expect(heading(wrapper)).toBe('Iris proposes · Research · Local')
    expect(iconPath(wrapper.find('.q-icon'))).toBe(ICONS.category)
    expect(find(wrapper, 'proposal').element.style.borderLeftColor).toBe(edgeOf())
    expect(find(wrapper, 'proposal-verity').attributes('aria-label')).toBe('Verity 50%')
    expect(find(wrapper, 'proposal-valence').attributes('aria-label')).toBe('Valence 0.00')
    expect(fill(wrapper, 'proposal-valence')).toContain('width: 50%')
  })

  it('cannot be staked without words', async () => {
    const { wrapper } = await mountProposal({ thought: undefined })
    expect(find(wrapper, 'proposal-thought').text()).toBe('')
    expect(find(wrapper, 'proposal-stake').attributes('disabled')).toBeDefined()
  })

  it('shows the thought it replies to and each it refers to once, and opens them', async () => {
    const { wrapper, router } = await mountProposal({ reply_to: 1, references: [1, 2, '2', 'proposal:gone'] })
    expect(find(wrapper, 'proposal-replies-to').exists()).toBe(true)
    await vi.waitFor(() => expect(find(wrapper, 'proposal-parent').text()).toContain('The river is rising.'))
    const refs = findAll(wrapper, 'proposal-reference')
    expect(refs.map((r) => r.text())).toEqual([expect.stringContaining('It rose a metre overnight.')])
    expect(findAll(wrapper, 'proposal-reference-proposal')).toHaveLength(0)
    await find(wrapper, 'proposal-parent').find('[data-test="reference-open"]').trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/t/1'))
    await refs[0].find('[data-test="reference-open"]').trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/t/2'))
  })

  it('draws a thought it refers to as a skeleton until it is read', async () => {
    let answer
    server.use(...rhizome({ 'GET /api/fourthought/reference': () => new Promise((resolve) => { answer = resolve }) }))
    rhizome.state.proposals.push(proposal({ references: [2] }))
    const { chat, router } = await signedIn()
    const wrapper = mountOne(chat, router)
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'))
    expect(find(wrapper, 'reference-pending').exists()).toBe(true)
    answer(HttpResponse.json({ entry: rhizome.state.entries[1] }))
    await vi.waitFor(() => expect(find(wrapper, 'proposal-reference').text()).toContain('It rose a metre overnight.'))
  })

  it('marks a thought it refers to as unavailable when the node cannot give it', async () => {
    server.use(...rhizome({
      'GET /api/fourthought/reference': ({ request }) => {
        const id = new URL(request.url).searchParams.get('id')
        return id === '98' ? HttpResponse.json({}) : HttpResponse.json({ error: 'referenced thought unavailable' }, { status: 404 })
      }
    }))
    const { wrapper } = await mountProposal({ references: [98, 99] })
    await vi.waitFor(() => expect(findAll(wrapper, 'proposal-reference').map((r) => r.text())).toEqual(['Reference unavailable', 'Reference unavailable']))
    expect(findAll(wrapper, 'proposal-reference').every((r) => r.classes('text-grey'))).toBe(true)
  })

  it('reads only the thoughts it has not read yet when what it refers to changes', async () => {
    const reads = referenceReads()
    const { wrapper } = await mountProposal({ references: [1] })
    await vi.waitFor(() => expect(reads).toEqual(['1']))
    await wrapper.setProps({ proposal: { ...wrapper.props('proposal'), references: [1, 2] } })
    await vi.waitFor(() => expect(findAll(wrapper, 'proposal-reference')).toHaveLength(2))
    expect(reads).toEqual(['1', '2'])
  })

  it('names another proposal it refers to that still waits', async () => {
    const { wrapper } = await mountProposal({ references: ['proposal:p2'] }, proposal({ id: 'p2', thought: 'The levee may hold.' }))
    expect(find(wrapper, 'proposal-reference-proposal').text()).toBe('Your proposal: “The levee may hold.”')
    expect(findAll(wrapper, 'proposal-reference')).toHaveLength(0)
  })

  it('waits for the proposal it replies to, and is no more visible than it', async () => {
    const { wrapper } = await mountProposal({ reply_to: 'proposal:p0', tier: 'global' }, proposal({ id: 'p0', thought: 'The river will crest.', tier: 'local' }))
    expect(find(wrapper, 'proposal-replies-to-proposal').text()).toBe('Replies to your proposal: “The river will crest.”')
    expect(find(wrapper, 'proposal-replies-to').exists()).toBe(false)
    expect(find(wrapper, 'proposal-waits').text()).toBe('Stake the proposal it replies to first')
    expect(find(wrapper, 'proposal-stake').attributes('disabled')).toBeDefined()
    expect(heading(wrapper)).toBe('Iris proposes · Prediction · Research · Local')
    await find(wrapper, 'proposal-edit').trigger('click')
    expect(find(wrapper, 'proposal-domain-tier').find('[data-tier="global"]').attributes('disabled')).toBeDefined()
  })

  it('treats a reply to a proposal no longer waiting as replying to nothing', async () => {
    const { wrapper } = await mountProposal({ reply_to: 'proposal:gone', references: undefined })
    expect(find(wrapper, 'proposal-replies-to-proposal').exists()).toBe(false)
    expect(find(wrapper, 'proposal-replies-to').exists()).toBe(false)
    expect(find(wrapper, 'proposal-waits').exists()).toBe(false)
  })

  it('starts a reply at the tier of the thought it replies to, and stakes it so', async () => {
    rhizome.state.entries[0].tier = 'private'
    const sent = decisions()
    const { wrapper } = await mountProposal({ reply_to: 1, tier: 'local' })
    await vi.waitFor(() => expect(heading(wrapper)).toBe('Iris proposes · Prediction · Research · Private'))
    await find(wrapper, 'proposal-stake').trigger('click')
    await vi.waitFor(() => expect(sent).toEqual([{ action: 'stake', edits: { tier: 'private' } }]))
  })

  it('keeps a reply\'s own tier where its parent allows it', async () => {
    rhizome.state.entries[0].tier = 'global'
    const sent = decisions()
    const { wrapper } = await mountProposal({ reply_to: 1, tier: 'local' })
    await vi.waitFor(() => expect(find(wrapper, 'proposal-parent').text()).toContain('The river is rising.'))
    expect(heading(wrapper)).toBe('Iris proposes · Prediction · Research · Global')
    await find(wrapper, 'proposal-edit').trigger('click')
    await wrapper.findComponent({ name: 'DomainTierPicker' }).vm.$emit('update:tier', 'local')
    expect(heading(wrapper)).toBe('Iris proposes · Prediction · Research · Local')
    await find(wrapper, 'proposal-stake').trigger('click')
    await vi.waitFor(() => expect(sent).toEqual([{ action: 'stake' }]))
  })

  it('pulls a tier chosen while its parent was still being read back to the parent\'s', async () => {
    let answer
    server.use(...rhizome({ 'GET /api/fourthought/reference': () => new Promise((resolve) => { answer = resolve }) }))
    const sent = decisions()
    const { wrapper } = await mountProposal({ reply_to: 1, tier: 'local' })
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'))
    await find(wrapper, 'proposal-edit').trigger('click')
    await wrapper.findComponent({ name: 'DomainTierPicker' }).vm.$emit('update:tier', 'global')
    expect(heading(wrapper)).toBe('Iris proposes · Prediction · Research · Global')
    answer(HttpResponse.json({ entry: { ...rhizome.state.entries[0], tier: 'private' } }))
    await vi.waitFor(() => expect(heading(wrapper)).toBe('Iris proposes · Prediction · Research · Private'))
    await find(wrapper, 'proposal-stake').trigger('click')
    await vi.waitFor(() => expect(sent).toEqual([{ action: 'stake', edits: { tier: 'private' } }]))
  })

  it('starts a proposal made after private reads as private, says why, and lets it be widened', async () => {
    const { wrapper } = await mountProposal({ tier: 'local', private_context: true })
    expect(find(wrapper, 'proposal-private').text()).toBe('Starts private: Iris read your private thoughts for this')
    expect(heading(wrapper)).toBe('Iris proposes · Prediction · Research · Private')
    await find(wrapper, 'proposal-edit').trigger('click')
    expect(find(wrapper, 'proposal-domain-tier').find('[data-tier="local"]').attributes('disabled')).toBeUndefined()
  })

  it("gives way to Iris's revision of a field edited here, when the node notes no edits", async () => {
    const { wrapper, chat } = await mountProposal({ tier: 'local' })
    await find(wrapper, 'proposal-edit').trigger('click')
    wrapper.findComponent({ name: 'DomainTierPicker' }).vm.$emit('update:tier', 'global')
    await flushPromises()
    expect(heading(wrapper)).toContain('Global')
    await wrapper.setProps({ proposal: { ...chat.proposals[0], tier: 'private' } })
    await flushPromises()
    expect(heading(wrapper)).toContain('Private')
  })

  it('stakes as proposed when nothing was changed', async () => {
    const sent = decisions()
    const { wrapper, chat } = await mountProposal()
    await find(wrapper, 'proposal-stake').trigger('click')
    await vi.waitFor(() => expect(chat.proposals).toEqual([]))
    expect(sent).toEqual([{ action: 'stake' }])
    expect(rhizome.state.entries.at(-1)).toMatchObject({ thought: 'The river will crest on Friday.', type: 'prediction' })
  })

  it('edits everything before staking, and sends only what differs from the proposal', async () => {
    const sent = decisions()
    const { wrapper } = await mountProposal()
    await find(wrapper, 'proposal-edit').trigger('click')
    expect(find(wrapper, 'proposal-edit').text()).toBe('Done')
    expect(find(wrapper, 'proposal-thought').exists()).toBe(false)
    expect(find(wrapper, 'proposal-verity').exists()).toBe(false)
    await wrapper.findComponent({ name: 'TypePicker' }).vm.$emit('update:modelValue', 'statement')
    const picker = wrapper.findComponent({ name: 'DomainTierPicker' })
    await picker.vm.$emit('update:domain', 'research')
    await picker.vm.$emit('update:tier', 'global')
    await find(wrapper, 'proposal-input').setValue('  The river may crest on Friday.  ')
    const sliders = wrapper.findComponent({ name: 'ThoughtSliders' })
    await sliders.vm.$emit('update:verity', 0.9)
    await sliders.vm.$emit('update:valence', 0.3)
    await find(wrapper, 'proposal-edit').trigger('click')
    expect(heading(wrapper)).toBe('Iris proposes · Statement · Research · Global')
    expect(find(wrapper, 'proposal-thought').text()).toBe('The river may crest on Friday.')
    expect(find(wrapper, 'proposal-verity').attributes('aria-label')).toBe('Verity 90%')
    expect(find(wrapper, 'proposal-valence').attributes('aria-label')).toBe('Valence +0.30')
    await find(wrapper, 'proposal-stake').trigger('click')
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    expect(sent[0]).toEqual({
      action: 'stake',
      edits: { thought: 'The river may crest on Friday.', type: 'statement', tier: 'global', verity: 0.9, valence: 0.3 }
    })
  })

  it('keeps its edits and open editor across a remount, until it is staked', async () => {
    const { wrapper, chat, router } = await mountProposal()
    await find(wrapper, 'proposal-edit').trigger('click')
    await find(wrapper, 'proposal-input').setValue('The river may crest on Saturday.')
    wrapper.unmount()
    const again = mountOne(chat, router)
    expect(find(again, 'proposal-input').element.value).toBe('The river may crest on Saturday.')
    await find(again, 'proposal-stake').trigger('click')
    await vi.waitFor(() => expect(rhizome.state.entries.at(-1)).toMatchObject({ thought: 'The river may crest on Saturday.' }))
    expect(Object.keys(localStorage).filter((k) => k.startsWith('fourthought-proposal-edits:'))).toEqual([])
  })

  describe('its references', () => {
    beforeEach(() => { rhizome.state.features = ['stake_confirmation', 'proposal_reference_edits'] })
    const open = (wrapper) => find(wrapper, 'proposal-edit').trigger('click')
    const staked = () => rhizome.state.entries.at(-1)

    it('can be removed while it is edited, and put back', async () => {
      const { wrapper } = await mountProposal({ references: [1, 2] })
      expect(find(wrapper, 'proposal-reference-remove').exists()).toBe(false)
      await open(wrapper)
      expect(find(wrapper, 'proposal-references-restore').exists()).toBe(false)
      await findAll(wrapper, 'proposal-reference-remove')[0].trigger('click')
      expect(findAll(wrapper, 'proposal-reference')).toHaveLength(1)
      await find(wrapper, 'proposal-reference-remove').trigger('click')
      expect(findAll(wrapper, 'proposal-reference')).toHaveLength(0)
      expect(find(wrapper, 'proposal-references-restore').text()).toBe('Put back 2 references')
      await find(wrapper, 'proposal-references-restore').trigger('click')
      expect(findAll(wrapper, 'proposal-reference')).toHaveLength(2)
      await findAll(wrapper, 'proposal-reference-remove')[0].trigger('click')
      const seen = decisions()
      await find(wrapper, 'proposal-stake').trigger('click')
      await vi.waitFor(() => expect(staked()).toMatchObject({ thought: 'The river will crest on Friday.', references: [2] }))
      expect(seen).toEqual([{ action: 'stake', edits: { references: [2] } }])
    })

    it('are not listed at all once every one is gone and the editor is closed', async () => {
      const { wrapper } = await mountProposal({ references: [1] })
      await open(wrapper)
      await find(wrapper, 'proposal-reference-remove').trigger('click')
      expect(find(wrapper, 'proposal-references').exists()).toBe(true)
      await open(wrapper)
      expect(find(wrapper, 'proposal-references').exists()).toBe(false)
    })

    it('stay as proposed on a node that cannot change them, whatever was kept', async () => {
      rhizome.state.features = ['stake_confirmation']
      const { chat, router } = await signedIn(proposal({ references: [1, 2] }))
      chat.keepEdits('p1', { references: [2] }, true)
      const wrapper = mountOne(chat, router)
      expect(find(wrapper, 'proposal-reference-remove').exists()).toBe(false)
      expect(findAll(wrapper, 'proposal-reference')).toHaveLength(2)
      await find(wrapper, 'proposal-stake').trigger('click')
      await vi.waitFor(() => expect(staked()).toMatchObject({ thought: 'The river will crest on Friday.', references: [1, 2] }))
    })

    it('put back here are staked, though the node noted them removed', async () => {
      const { wrapper } = await mountProposal({ references: [1, 2], speaker_edits: { references: [2] } })
      expect(findAll(wrapper, 'proposal-reference')).toHaveLength(1)
      await open(wrapper)
      await find(wrapper, 'proposal-references-restore').trigger('click')
      await find(wrapper, 'proposal-stake').trigger('click')
      await vi.waitFor(() => expect(staked()).toMatchObject({ thought: 'The river will crest on Friday.', references: [1, 2] }))
    })

    it('are all shown again when those kept no longer fit the proposal', async () => {
      const { chat, router } = await signedIn(proposal({ references: [1, 2] }))
      chat.keepEdits('p1', { thought: 'Edited.', references: ['proposal:gone'] }, false)
      const wrapper = mountOne(chat, router)
      expect(findAll(wrapper, 'proposal-reference')).toHaveLength(2)
      expect(find(wrapper, 'proposal-thought').text()).toBe('Edited.')
      wrapper.unmount()
      delete rhizome.state.proposals[0].references
      await chat.loadProposals()
      chat.keepEdits('p1', { references: [1] }, false)
      expect(find(mountOne(chat, router), 'proposal-references').exists()).toBe(false)
    })

    it('that name another proposal can be removed, and the rest follow one that is staked', async () => {
      const { wrapper, chat } = await mountProposal(
        { references: [1, 'proposal:p2', 'proposal:p3'] },
        proposal({ id: 'p2', thought: 'The dam is full.' }), proposal({ id: 'p3', thought: 'Rain is due.' }))
      await open(wrapper)
      await findAll(wrapper, 'proposal-reference-remove')[2].trigger('click')
      expect(findAll(wrapper, 'proposal-reference-proposal').map((el) => el.text())).toEqual([expect.stringContaining('The dam is full.')])
      const dam = await chat.stakeProposal('p2')
      await vi.waitFor(() => expect(chat.proposals.find((p) => p.id === 'p1').references).toEqual([1, dam.id, 'proposal:p3']))
      await wrapper.setProps({ proposal: chat.proposals.find((p) => p.id === 'p1') })
      expect(findAll(wrapper, 'proposal-reference')).toHaveLength(2)
      await find(wrapper, 'proposal-stake').trigger('click')
      await vi.waitFor(() => expect(staked()).toMatchObject({ thought: 'The river will crest on Friday.', references: [1, dam.id] }))
    })

    it('give way to those Iris chose since', async () => {
      const { wrapper, chat } = await mountProposal({ references: [1, 2] })
      await open(wrapper)
      await findAll(wrapper, 'proposal-reference-remove')[0].trigger('click')
      await wrapper.setProps({ proposal: { ...chat.proposals[0], references: [3] } })
      expect(findAll(wrapper, 'proposal-reference')).toHaveLength(1)
      expect(find(wrapper, 'proposal-references-restore').exists()).toBe(false)
      await findAll(wrapper, 'proposal-reference-remove')[0].trigger('click')
      await wrapper.setProps({ proposal: { ...chat.proposals[0], references: undefined } })
      expect(find(wrapper, 'proposal-references').exists()).toBe(false)
      await wrapper.setProps({ proposal: { ...chat.proposals[0], references: [1] } })
      expect(findAll(wrapper, 'proposal-reference')).toHaveLength(1)
    })
  })

  it('discards it on the node', async () => {
    const { wrapper, chat } = await mountProposal()
    const before = rhizome.state.entries.length
    await find(wrapper, 'proposal-discard').trigger('click')
    await vi.waitFor(() => expect(chat.proposals).toEqual([]))
    expect(await chat.settleDiscard()).toBe(true)
    expect(rhizome.state.proposals[0].status).toBe('discarded')
    expect(rhizome.state.entries).toHaveLength(before)
  })

  it('turns its buttons off while the node decides, and shows the node\'s refusal', async () => {
    let answer
    server.use(...rhizome({ 'POST /api/chat/proposals/:id': () => new Promise((resolve) => { answer = resolve }) }))
    const { wrapper } = await mountProposal()
    await find(wrapper, 'proposal-stake').trigger('click')
    await vi.waitFor(() => expect(answer).toBeTypeOf('function'))
    expect(find(wrapper, 'proposal-discard').attributes('disabled')).toBeDefined()
    expect(find(wrapper, 'proposal-edit').attributes('disabled')).toBeDefined()
    answer(HttpResponse.json({ error: 'the node is read-only' }, { status: 500 }))
    await vi.waitFor(() => expect(find(wrapper, 'proposal-error').text()).toBe('the node is read-only'))
    expect(find(wrapper, 'proposal-discard').attributes('disabled')).toBeUndefined()
  })

  it('is staked as shown here by Stake all, but never left without words', async () => {
    const { chat, router } = await signedIn(proposal(), proposal({ id: 'p2', thought: 'The levee may hold.' }))
    const first = mountOne(chat, router, 'p1')
    const second = mountOne(chat, router, 'p2')
    await find(first, 'proposal-edit').trigger('click')
    await find(first, 'proposal-input').setValue('   ')
    await find(second, 'proposal-edit').trigger('click')
    await find(second, 'proposal-input').setValue('The levee will hold.')
    const before = rhizome.state.entries.length
    await chat.stakeAll()
    expect(rhizome.state.entries.slice(before).map((e) => e.thought)).toEqual(['The levee will hold.'])
    expect(chat.proposals.map((p) => p.id)).toEqual(['p1'])
  })

  it('leaves Stake all to stake it as proposed once it is gone', async () => {
    const { wrapper, chat } = await mountProposal()
    await find(wrapper, 'proposal-edit').trigger('click')
    await find(wrapper, 'proposal-input').setValue('The river may crest on Saturday.')
    wrapper.unmount()
    await chat.stakeAll()
    expect(rhizome.state.entries.at(-1)).toMatchObject({ thought: 'The river will crest on Friday.' })
  })

  it('eases to its new height as its editor opens and closes', async () => {
    const { wrapper } = await mountProposal()
    const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function () {
      return this.querySelector('[data-test="proposal-editor"]') ? 320 : 140
    })
    const animate = vi.fn(() => ({}))
    const real = HTMLElement.prototype.animate
    HTMLElement.prototype.animate = animate
    try {
      const el = wrapper.element
      const heights = () => animate.mock.calls.filter((_, i) => animate.mock.instances[i] === el).map(([frames]) => frames)
      await find(wrapper, 'proposal-edit').trigger('click')
      await vi.waitFor(() => expect(heights()).toContainEqual([{ height: '140px' }, { height: '320px' }]))
      await find(wrapper, 'proposal-edit').trigger('click')
      await vi.waitFor(() => expect(heights()).toContainEqual([{ height: '320px' }, { height: '140px' }]))
    } finally {
      HTMLElement.prototype.animate = real
      height.mockRestore()
    }
  })
})

describe("a proposal from the node's review queue", () => {
  const queue = (fields = {}, status = 'pending') => {
    const { id, thought, type, domain, tier, verity, valence, author, reply_to, references } = proposal(fields)
    rhizome.state.features = []
    rhizome.state.stakeQueue = { conversation_id: 'c1', review: true, entries: [{ id, status, payload: { thought, type, domain, tier, verity, valence, author, reply_to, references } }] }
  }
  async function mountQueued (fields, status) {
    queue(fields, status)
    const { chat, router } = await signedIn()
    const wrapper = mountOne(chat, router)
    await flushPromises()
    return { wrapper, chat }
  }

  it('changes only in its text and scores, and is not discarded alone', async () => {
    const { wrapper } = await mountQueued()
    expect(find(wrapper, 'proposal-discard').exists()).toBe(false)
    await find(wrapper, 'proposal-edit').trigger('click')
    expect(find(wrapper, 'proposal-type').exists()).toBe(false)
    expect(find(wrapper, 'proposal-domain-tier').exists()).toBe(false)
    await find(wrapper, 'proposal-input').setValue('  The river crests Friday.  ')
    await find(wrapper, 'proposal-stake').trigger('click')
    await vi.waitFor(() => expect(rhizome.state.entries.at(-1)).toMatchObject({ thought: 'The river crests Friday.', type: 'prediction', tier: 'local' }))
  })

  it('loses references only where the queue can take them away', async () => {
    const { wrapper } = await mountQueued({ references: [1, 2] })
    await find(wrapper, 'proposal-edit').trigger('click')
    expect(find(wrapper, 'proposal-reference-remove').exists()).toBe(false)
    rhizome.state.stakeQueue.reference_edits = true
    await useChatStore().loadProposals()
    await findAll(wrapper, 'proposal-reference-remove')[0].trigger('click')
    await find(wrapper, 'proposal-stake').trigger('click')
    await vi.waitFor(() => expect(rhizome.state.entries.at(-1)).toMatchObject({ thought: 'The river will crest on Friday.', references: [2] }))
  })

  it('keeps its own tier under a narrower thought', async () => {
    rhizome.state.entries[0].tier = 'private'
    const { wrapper } = await mountQueued({ reply_to: 1, tier: 'local' })
    await vi.waitFor(() => expect(find(wrapper, 'proposal-parent').text()).toContain('The river is rising.'))
    expect(heading(wrapper)).toContain('Local')
  })

  it('that may already be staked is not staked again', async () => {
    const { wrapper, chat } = await mountQueued({}, 'submitting')
    expect(find(wrapper, 'proposal-unverified').text()).toContain('may have worked')
    expect(find(wrapper, 'proposal-stake').attributes('disabled')).toBeDefined()
    expect(find(wrapper, 'proposal-edit').attributes('disabled')).toBeDefined()
    await chat.stakeAll()
    expect(rhizome.state.entries).toHaveLength(3)
  })
})
