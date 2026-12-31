import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { http, HttpResponse } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome, SINGLE_CLAIM_MESSAGE } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { KEYS, getKV } from 'src/persistence/index.js'
import { RhizomeError } from 'src/services/rhizome/errors.js'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'
import { useSettingsStore } from 'src/stores/settings.js'
import { useComposerStore } from 'src/stores/composer.js'
import { useOutboxStore } from 'src/stores/outbox.js'

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

const DEFAULTS = {
  thought: '',
  type: 'statement',
  domain: 'cognicism',
  verity: 0.5,
  valence: 0,
  tier: 'local',
  reply_to: null,
  peer_id: null,
  references: [],
  mentions: [],
  iris_assessment_receipt: null
}

async function asAlice () {
  rhizome.signIn('alice')
  await useSessionStore().init()
}

/** A stored draft owned by alice on the fake node, unless `owner` says otherwise. */
const own = (fields, owner = {}) => ({ speakerId: 'spk-alice', nodeUrl: NODE, ...owner, ...fields })

async function signedIn () {
  await asAlice()
  const composer = useComposerStore()
  await composer.load()
  return composer
}

/** Every thought's text in order, the draft at its place. */
const texts = (composer) => {
  const list = composer.others.map((t) => t.thought)
  list.splice(composer.activeIndex, 0, composer.draft.thought)
  return list
}

/** Writes `text` as the draft and splits it into thoughts at its sentence ends. */
function writeThoughts (composer, text) {
  composer.update({ thought: text })
  composer.splitDraft()
}

/** Records the JSON body of every request to `path`. */
function bodiesOf (path) {
  const bodies = []
  server.events.on('request:start', async ({ request }) => {
    if (new URL(request.url).pathname === path) bodies.push(await request.clone().json())
  })
  return bodies
}

const fail = (route, status, error) =>
  server.use(...rhizome({ [route]: () => HttpResponse.json({ error }, { status }) }))

const persistTimers = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })

describe('useComposerStore', () => {
  describe('load', () => {
    it('starts from the settings defaults', async () => {
      await useSettingsStore().setDefaults({ tier: 'global', domain: 'art' })
      setActivePinia(createPinia())
      const composer = useComposerStore()
      await composer.load()
      expect(composer.draft).toEqual({ ...DEFAULTS, tier: 'global', domain: 'art' })
      expect(composer.others).toEqual([])
      expect(composer.fieldErrors).toEqual({})
    })

    it('merges valid stored fields and ignores invalid ones', async () => {
      await asAlice()
      await getKV().set(KEYS.draft, own({
        thought: 'Saved thought.',
        type: 'oracle',
        domain: 'health',
        verity: 3,
        valence: -0.5,
        tier: 'secret',
        reply_to: 'fourthought:stake:x',
        peer_id: 'rhizome:peer',
        references: [{ id: 4 }, { id: 'nope' }, null, { id: 'fourthought:stake:y' }],
        iris_assessment_receipt: 'r-1'
      }))
      const composer = useComposerStore()
      await composer.load()
      expect(composer.draft).toEqual({
        ...DEFAULTS,
        thought: 'Saved thought.',
        domain: 'health',
        valence: -0.5,
        reply_to: 'fourthought:stake:x',
        peer_id: 'rhizome:peer',
        references: [{ id: 4 }, { id: 'fourthought:stake:y' }]
      })
      expect(composer.draft.iris_assessment_receipt).toBeNull()
      expect(composer.replyTarget).toEqual({ id: 'fourthought:stake:x', thought: '', speaker: '' })
    })

    it('ignores wrong field types', async () => {
      await asAlice()
      await getKV().set(KEYS.draft, own({
        thought: 5, verity: 'high', reply_to: 0, peer_id: '', references: 'x', iris_assessment_receipt: 3
      }))
      const composer = useComposerStore()
      await composer.load()
      expect(composer.draft).toEqual(DEFAULTS)
      expect(composer.replyTarget).toBeNull()
    })

    it('ignores a stored value that is not an object', async () => {
      await asAlice()
      await getKV().set(KEYS.draft, 'junk')
      const composer = useComposerStore()
      await composer.load()
      expect(composer.draft).toEqual(DEFAULTS)
    })

    it('ignores a stored draft owned by another speaker or node, or by nobody', async () => {
      await asAlice()
      for (const stored of [
        own({ thought: 'Reader\'s.' }, { speakerId: 'spk-reader' }),
        own({ thought: 'Other node.' }, { nodeUrl: 'https://other.test' }),
        { thought: 'Nobody\'s.', reply_to: 2 }
      ]) {
        setActivePinia(createPinia())
        await getKV().set(KEYS.draft, stored)
        const composer = useComposerStore()
        await useSessionStore().init()
        await composer.load()
        expect(composer.draft).toEqual(DEFAULTS)
        expect(composer.replyTarget).toBeNull()
      }
    })

    it('reads the stored draft again once a speaker is known', async () => {
      await getKV().set(KEYS.draft, own({ thought: 'Mine.' }))
      const composer = useComposerStore()
      await composer.load()
      expect(composer.draft).toEqual(DEFAULTS)
      await asAlice()
      await composer.load()
      expect(composer.draft.thought).toBe('Mine.')
    })

    it('is single-flight', async () => {
      await asAlice()
      const get = vi.spyOn(getKV(), 'get')
      const composer = useComposerStore()
      await Promise.all([composer.load(), composer.load()])
      await composer.load()
      expect(get.mock.calls.filter(([key]) => key === KEYS.draft)).toHaveLength(1)
    })

    it('keeps defaults and tries again after a storage failure', async () => {
      await asAlice()
      const composer = useComposerStore()
      const kv = getKV()
      const original = kv.get.bind(kv)
      const get = vi.spyOn(kv, 'get')
        .mockImplementation((key) => (key === KEYS.draft ? Promise.reject(new Error('disk')) : original(key)))
      await composer.load()
      expect(composer.draft).toEqual(DEFAULTS)
      get.mockRestore()
      await getKV().set(KEYS.draft, own({ thought: 'Later.' }))
      await composer.load()
      expect(composer.draft.thought).toBe('Later.')
    })

    it('keeps fields changed before load() is called', async () => {
      await asAlice()
      await getKV().set(KEYS.draft, own({ thought: 'Stored.', valence: 0.5 }))
      const composer = useComposerStore()
      composer.setReplyTarget({ id: 7, thought: 'Parent.' })
      await composer.load()
      expect(composer.draft).toMatchObject({ thought: 'Stored.', valence: 0.5, reply_to: 7 })
      expect(composer.replyTarget).toMatchObject({ id: 7, thought: 'Parent.' })
    })

    it('keeps fields changed while the read is out', async () => {
      await asAlice()
      await getKV().set(KEYS.draft, own({ thought: 'Stored.', valence: 0.5 }))
      const composer = useComposerStore()
      const loading = composer.load()
      composer.update({ thought: 'Typed.' })
      await loading
      expect(composer.draft).toMatchObject({ thought: 'Typed.', valence: 0.5 })
    })
  })

  describe('another page', () => {
    it("takes the draft another page stores, such as the extension's popup", async () => {
      const composer = await signedIn()
      await getKV().set(KEYS.draft, own({ thought: 'From the popup.', type: 'question', tier: 'global' }))
      await vi.waitFor(() => expect(composer.draft).toMatchObject({ thought: 'From the popup.', type: 'question', tier: 'global' }))
    })

    it("clears when another page stakes or resets it, and ignores another speaker's", async () => {
      const composer = await signedIn()
      await getKV().set(KEYS.draft, own({ thought: 'From the popup.' }))
      await vi.waitFor(() => expect(composer.draft.thought).toBe('From the popup.'))
      await getKV().set(KEYS.draft, own({ thought: 'Not mine.' }, { speakerId: 'spk-bob' }))
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(composer.draft.thought).toBe('From the popup.')
      await getKV().remove(KEYS.draft)
      await vi.waitFor(() => expect(composer.draft).toEqual(DEFAULTS))
    })

    it('knows its own save handed back in another key order, and keeps the thoughts\' keys', async () => {
      const composer = await signedIn()
      writeThoughts(composer, 'One. Two.')
      composer.flush()
      const keys = composer.others.map((t) => t.key)
      const saved = await getKV().get(KEYS.draft)
      const reordered = Object.fromEntries(Object.entries(saved).reverse())
      reordered.others = saved.others.map((t) => Object.fromEntries(Object.entries(t).reverse()))
      await getKV().set(KEYS.draft, reordered)
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(composer.others.map((t) => t.key)).toEqual(keys)
      // A real change from elsewhere updates the thoughts in place.
      await getKV().set(KEYS.draft, { ...saved, others: [{ ...saved.others[0], thought: 'Two, edited.' }] })
      await vi.waitFor(() => expect(composer.others[0].thought).toBe('Two, edited.'))
      expect(composer.others.map((t) => t.key)).toEqual(keys)
    })

    it('keeps an edit here whose save is still pending, and stores it at once on flush', async () => {
      const composer = await signedIn()
      composer.update({ thought: 'Typed here.' })
      await getKV().set(KEYS.draft, own({ thought: 'From the popup.' }))
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(composer.draft.thought).toBe('Typed here.')
      composer.flush()
      await vi.waitFor(async () => expect(await getKV().get(KEYS.draft)).toMatchObject(own({ thought: 'Typed here.' })))
      expect(composer.draft.thought).toBe('Typed here.')
    })
  })

  describe('update', () => {
    it('applies at once and persists a plain object with its owner after 500 ms', async () => {
      const composer = await signedIn()
      persistTimers()
      composer.update({ thought: 'A' })
      composer.update({ thought: 'AB', references: [{ id: 1 }] })
      expect(composer.draft.thought).toBe('AB')
      await vi.advanceTimersByTimeAsync(499)
      expect(await getKV().get(KEYS.draft)).toBeUndefined()
      await vi.advanceTimersByTimeAsync(1)
      await vi.waitFor(async () => {
        const { iris_assessment_receipt: _r, ...stored } = DEFAULTS
        expect(await getKV().get(KEYS.draft)).toEqual(own({ ...stored, thought: 'AB', references: [{ id: 1 }] }))
      })
    })

    it('never persists the receipt', async () => {
      const composer = await signedIn()
      persistTimers()
      composer.update({ thought: 'A', iris_assessment_receipt: 'r' })
      await vi.advanceTimersByTimeAsync(500)
      await vi.waitFor(async () => expect((await getKV().get(KEYS.draft))?.thought).toBe('A'))
      expect(await getKV().get(KEYS.draft)).not.toHaveProperty('iris_assessment_receipt')
      expect(composer.draft.iris_assessment_receipt).toBe('r')
    })

    it('writes nothing after cancelPersist or reset', async () => {
      const composer = await signedIn()
      const set = vi.spyOn(getKV(), 'set')
      persistTimers()
      composer.update({ thought: 'A' })
      composer.cancelPersist()
      await vi.advanceTimersByTimeAsync(500)
      composer.update({ thought: 'B' })
      await composer.reset()
      await vi.advanceTimersByTimeAsync(500)
      expect(set).not.toHaveBeenCalled()
    })

    it('writes nothing once the session belongs to another account or to nobody', async () => {
      const composer = await signedIn()
      const session = useSessionStore()
      persistTimers()
      composer.update({ thought: 'Alice\'s.' })
      await session.logout()
      await vi.advanceTimersByTimeAsync(500)
      expect(await getKV().get(KEYS.draft)).toBeUndefined()
      await session.login('alice', 'correct horse battery')
      composer.update({ thought: 'Alice\'s again.' })
      await session.login('reader', 'fictional reader password')
      await vi.advanceTimersByTimeAsync(500)
      expect(await getKV().get(KEYS.draft)).toBeUndefined()
    })

    it('ignores a storage failure', async () => {
      const composer = await signedIn()
      const set = vi.spyOn(getKV(), 'set').mockRejectedValue(new Error('full'))
      persistTimers()
      composer.update({ thought: 'A' })
      await vi.advanceTimersByTimeAsync(500)
      expect(set).toHaveBeenCalled()
    })

    it('clears the receipt and the thought error when the thought changes', async () => {
      const composer = useComposerStore()
      await composer.load()
      composer.update({ thought: 'A', iris_assessment_receipt: 'r' })
      expect(composer.draft.iris_assessment_receipt).toBe('r')
      composer.fieldErrors = { thought: 'bad', form: 'kept' }
      composer.update({ valence: 0.3 })
      expect(composer.draft.iris_assessment_receipt).toBe('r')
      composer.update({ thought: 'A' })
      expect(composer.draft.iris_assessment_receipt).toBe('r')
      expect(composer.fieldErrors).toEqual({ thought: 'bad', form: 'kept' })
      composer.update({ thought: 'B' })
      expect(composer.draft.iris_assessment_receipt).toBeNull()
      expect(composer.fieldErrors).toEqual({ form: 'kept' })
    })
  })

  describe('references', () => {
    it('adds once per id and removes', async () => {
      const composer = useComposerStore()
      await composer.load()
      composer.addReference({ id: 3 })
      composer.addReference({ id: 3 })
      composer.addReference({ id: 'fourthought:stake:a', peer_id: 'p' })
      expect(composer.draft.references).toEqual([{ id: 3 }, { id: 'fourthought:stake:a', peer_id: 'p' }])
      composer.removeReference(3)
      expect(composer.draft.references).toEqual([{ id: 'fourthought:stake:a', peer_id: 'p' }])
    })

    it('ignores a reference without a thought id', async () => {
      const composer = useComposerStore()
      await composer.load()
      for (const bad of [null, {}, { id: 0 }, { id: 'https://example.com' }, { id: '3' }]) composer.addReference(bad)
      expect(composer.draft.references).toEqual([])
    })
  })

  describe('setReplyTarget', () => {
    it('holds a reply to its parent\'s tier or narrower', async () => {
      const composer = useComposerStore()
      await composer.load()
      composer.update({ tier: 'global' })
      composer.setReplyTarget({ id: 1, thought: 'Local thought', tier: 'local' })
      expect(composer.tierLimit).toBe('local')
      expect(composer.draft.tier).toBe('local')
      expect([composer.allowsTier('private'), composer.allowsTier('local'), composer.allowsTier('global')]).toEqual([true, true, false])
      composer.update({ tier: 'global' })
      expect(composer.draft.tier).toBe('local')
      composer.update({ tier: 'private' })
      expect(composer.draft.tier).toBe('private')
      composer.setReplyTarget({ id: 2, thought: 'Private thought', tier: 'private' })
      expect(composer.draft.tier).toBe('private')
      composer.setReplyTarget(null)
      expect(composer.tierLimit).toBeNull()
      composer.update({ tier: 'global' })
      expect(composer.draft.tier).toBe('global')
    })

    it("takes its parent's domain, and gives it back when it is no reply", async () => {
      const composer = useComposerStore()
      await composer.load()
      composer.setReplyTarget({ id: 1, domain: 'health' })
      expect(composer.draft.domain).toBe('health')
      // Another parent, whose domain is not known, and a third.
      composer.setReplyTarget({ id: 2 })
      expect(composer.draft.domain).toBe('cognicism')
      composer.setReplyTarget({ id: 1, domain: 'health' })
      composer.setReplyTarget({ id: 3, domain: 'art' })
      expect(composer.draft.domain).toBe('art')
      composer.setReplyTarget(null)
      expect(composer.draft.domain).toBe('cognicism')
      // One chosen meanwhile stays.
      composer.setReplyTarget({ id: 1, domain: 'health' })
      composer.update({ domain: 'music' })
      composer.setReplyTarget(null)
      expect(composer.draft.domain).toBe('music')
    })

    it("takes its parent's tier, and gives it back when it is no reply", async () => {
      const composer = useComposerStore()
      await composer.load()
      composer.update({ tier: 'private' })
      composer.setReplyTarget({ id: 1, tier: 'global' })
      expect(composer.draft.tier).toBe('global')
      composer.setReplyTarget({ id: 2, tier: 'local' })
      expect(composer.draft.tier).toBe('local')
      // Another parent, whose tier is not known.
      composer.setReplyTarget({ id: 3 })
      expect(composer.draft.tier).toBe('private')
      composer.setReplyTarget({ id: 1, tier: 'global' })
      composer.setReplyTarget(null)
      expect(composer.draft.tier).toBe('private')
      // One chosen meanwhile stays.
      composer.setReplyTarget({ id: 1, tier: 'global' })
      composer.update({ tier: 'local' })
      composer.setReplyTarget(null)
      expect(composer.draft.tier).toBe('local')
    })

    it("starts the next thought in the default domain once a reply is reset", async () => {
      const composer = useComposerStore()
      await composer.load()
      composer.setReplyTarget({ id: 1, domain: 'health' })
      await composer.reset()
      composer.setReplyTarget(null)
      expect(composer.draft.domain).toBe('cognicism')
    })

    it('targets a local entry and keeps display data', async () => {
      const composer = useComposerStore()
      await composer.load()
      composer.setReplyTarget({ id: 1, thought: 'The river is rising.', username: 'Alice', peer_id: 'ignored' })
      expect(composer.draft).toMatchObject({ reply_to: 1, peer_id: null })
      expect(composer.replyTarget).toEqual({ id: 1, thought: 'The river is rising.', speaker: 'Alice', tier: null, type: '' })
      composer.setReplyTarget(null)
      expect(composer.draft).toMatchObject({ reply_to: null, peer_id: null })
      expect(composer.replyTarget).toBeNull()
    })

    it('keeps peer_id null for a remote entry without one', async () => {
      const composer = useComposerStore()
      await composer.load()
      composer.setReplyTarget({ id: 'x', remote: true })
      expect(composer.draft).toMatchObject({ reply_to: 'x', peer_id: null })
    })
  })

  describe('reset', () => {
    it('restores the defaults, drops a pending persist and removes the stored draft', async () => {
      const composer = useComposerStore()
      await composer.load()
      await getKV().set(KEYS.draft, { thought: 'old' })
      composer.setReplyTarget({ id: 1 })
      persistTimers()
      composer.update({ thought: 'pending' })
      composer.fieldErrors = { form: 'x' }
      await composer.reset()
      await vi.advanceTimersByTimeAsync(1000)
      vi.useRealTimers()
      expect(composer.draft).toEqual(DEFAULTS)
      expect(composer.replyTarget).toBeNull()
      expect(composer.fieldErrors).toEqual({})
      expect(await getKV().get(KEYS.draft)).toBeUndefined()
    })

    it('ignores a storage failure', async () => {
      const composer = useComposerStore()
      vi.spyOn(getKV(), 'remove').mockRejectedValue(new Error('x'))
      await expect(composer.reset()).resolves.toBeUndefined()
    })
  })

  describe('clear', () => {
    it('returns to a fresh single draft with the settings defaults and removes the stored draft', async () => {
      const composer = await signedIn()
      useSettingsStore().setDefaults({ tier: 'global', domain: 'health' })
      composer.addThought()
      composer.setReplyTarget({ id: 1, thought: 'Parent.' })
      composer.addReference({ id: 2 })
      persistTimers()
      composer.update({ thought: 'pending', type: 'question', verity: 0.9, valence: -0.4, iris_assessment_receipt: { r: 1 } })
      composer.fieldErrors = { thought: 'x' }
      await composer.clear()
      await vi.advanceTimersByTimeAsync(1000)
      vi.useRealTimers()
      expect(composer.draft).toEqual({ ...DEFAULTS, tier: 'global', domain: 'health' })
      expect(composer.replyTarget).toBeNull()
      expect(composer.others).toEqual([])
      expect(composer.activeIndex).toBe(0)
      expect(composer.fieldErrors).toEqual({})
      expect(await getKV().get(KEYS.draft)).toBeUndefined()
      expect(useSessionStore().account.speaker.speaker_id).toBe('spk-alice')
    })

    it('is not undone by a load still reading the stored draft', async () => {
      await asAlice()
      await getKV().set(KEYS.draft, own({ thought: 'Stored.', verity: 0.9, references: [{ id: 3 }] }))
      vi.spyOn(getKV(), 'remove').mockRejectedValue(new Error('disk'))
      const composer = useComposerStore()
      const loading = composer.load()
      await composer.clear()
      await loading
      expect(composer.draft).toEqual(DEFAULTS)
    })

    it('leaves nothing behind that would hide a later stored draft once no load is pending', async () => {
      const composer = useComposerStore()
      await composer.load()
      await composer.clear()
      await asAlice()
      await getKV().set(KEYS.draft, own({ thought: 'Stored.', verity: 0.9 }))
      await composer.load()
      expect(composer.draft).toMatchObject({ thought: 'Stored.', verity: 0.9 })
    })

    it('drops a distill answer that arrives after it', async () => {
      const composer = await signedIn()
      let release
      vi.spyOn(useRhizome(), 'distill').mockReturnValue(new Promise((resolve) => { release = resolve }))
      composer.update({ thought: 'A. B.' })
      const pending = composer.distill()
      await composer.clear()
      release({ thoughts: [{ thought: 'A.' }, { thought: 'B.' }] })
      await pending
      expect(texts(composer)).toEqual([''])
    })

    it('does nothing while staking', async () => {
      const composer = await signedIn()
      let release
      vi.spyOn(useRhizome(), 'stake').mockReturnValue(new Promise((resolve) => { release = resolve }))
      await getKV().set(KEYS.draft, own({ thought: 'Kept.' }))
      composer.update({ thought: 'Staking.', verity: 0.9 })
      const staking = composer.stakeOne()
      expect(composer.staking).toBe(true)
      await composer.clear()
      expect(composer.draft).toMatchObject({ thought: 'Staking.', verity: 0.9 })
      expect(await getKV().get(KEYS.draft)).toMatchObject({ thought: 'Kept.' })
      release({ id: 7, thought: 'Staking.' })
      expect(await staking).toEqual({ id: 7, thought: 'Staking.' })
    })

    it.each([
      ['distill', 'distilling', (c) => c.distill()],
      ['suggest', 'suggesting', (c) => c.suggest()]
    ])('frees %s for a new request at once', async (method, flag, call) => {
      const composer = await signedIn()
      composer.update({ thought: 'Same.' })
      const releases = []
      const spy = vi.spyOn(useRhizome(), method).mockImplementation(() => new Promise((resolve) => { releases.push(resolve) }))
      const first = call(composer)
      expect(composer[flag]).toBe(true)
      await composer.clear()
      expect(composer[flag]).toBe(false)
      composer.update({ thought: 'Same.' })
      const second = call(composer)
      expect(spy).toHaveBeenCalledTimes(2)
      expect(composer[flag]).toBe(true)
      releases[0](method === 'distill' ? { thoughts: [{ thought: 'Old.' }] } : { type: 'question' })
      await first
      expect(composer[flag]).toBe(true)
      releases[1](method === 'distill' ? { thoughts: [{ thought: 'New.' }] } : { type: 'prediction' })
      await second
      expect(composer[flag]).toBe(false)
      if (method === 'distill') expect(texts(composer)).toEqual(['New.'])
      else expect(composer.draft.type).toBe('prediction')
    })

    it('drops a suggestion that arrives after it, even for the same text', async () => {
      const composer = await signedIn()
      let release
      vi.spyOn(useRhizome(), 'suggest').mockReturnValue(new Promise((resolve) => { release = resolve }))
      composer.update({ thought: 'Same.' })
      const pending = composer.suggest()
      await composer.clear()
      composer.update({ thought: 'Same.' })
      release({ type: 'prediction', verity: 0.9 })
      await pending
      expect(composer.draft).toMatchObject({ thought: 'Same.', type: 'statement', verity: 0.5 })
    })
  })

  describe('forgetAccount', () => {
    it('frees distill and suggest from requests it drops', async () => {
      const composer = await signedIn()
      const releases = []
      const hold = () => new Promise((resolve) => { releases.push(resolve) })
      vi.spyOn(useRhizome(), 'distill').mockImplementation(hold)
      vi.spyOn(useRhizome(), 'suggest').mockImplementation(hold)
      composer.update({ thought: 'X.' })
      const pending = [composer.distill(), composer.suggest()]
      composer.forgetAccount()
      expect(composer.distilling).toBe(false)
      expect(composer.suggesting).toBe(false)
      releases[0]({ thoughts: [] })
      releases[1]({})
      await Promise.all(pending)
      expect(composer.distilling).toBe(false)
      expect(composer.suggesting).toBe(false)
    })

    it('clears everything held in memory and keeps the stored draft', async () => {
      const composer = await signedIn()
      await composer.distill('One. Two.')
      composer.setReplyTarget({ id: 1, thought: 'Private parent.', username: 'Alice' })
      composer.addReference({ id: 2, preview: 'Referenced text.' })
      composer.fieldErrors = { form: 'x' }
      await getKV().set(KEYS.draft, own({ thought: 'Stored.' }))
      persistTimers()
      composer.update({ thought: 'Pending.', iris_assessment_receipt: 'r' })
      composer.forgetAccount()
      await vi.advanceTimersByTimeAsync(1000)
      expect(composer.draft).toEqual(DEFAULTS)
      expect(composer.replyTarget).toBeNull()
      expect(composer.others).toEqual([])
      expect(composer.fieldErrors).toEqual({})
      expect(await getKV().get(KEYS.draft)).toEqual(own({ thought: 'Stored.' }))
    })

    it('drops a read from before it, so the next account\'s draft stands', async () => {
      await asAlice()
      await getKV().set(KEYS.draft, own({ thought: 'Alice\'s.', type: 'statement' }))
      const kv = getKV()
      const realGet = kv.get.bind(kv)
      let release
      const get = vi.spyOn(kv, 'get').mockImplementation((key) => {
        if (key !== KEYS.draft || release) return realGet(key)
        // Alice's stored draft, delivered late.
        const value = realGet(key)
        return new Promise((resolve) => { release = () => resolve(value) })
      })
      const composer = useComposerStore()
      const stale = composer.load()
      await vi.waitFor(() => expect(release).toBeTypeOf('function'))

      composer.forgetAccount()
      rhizome.signIn('reader')
      await useSessionStore().revalidate()
      await kv.set(KEYS.draft, own({ thought: 'Reader\'s.', type: 'question' }, { speakerId: 'spk-reader' }))
      const current = composer.load()
      await current
      expect(composer.draft).toMatchObject({ thought: 'Reader\'s.', type: 'question' })

      release()
      await stale
      expect(composer.draft).toMatchObject({ thought: 'Reader\'s.', type: 'question' })
      const reads = get.mock.calls.length
      // The reader's read is still the kept one, so a later load reads nothing.
      await composer.load()
      expect(get.mock.calls.length).toBe(reads)
    })

    it('makes the next load read the stored draft again', async () => {
      const composer = await signedIn()
      await getKV().set(KEYS.draft, own({ thought: 'Stored.' }))
      composer.forgetAccount()
      await composer.load()
      expect(composer.draft.thought).toBe('Stored.')
    })

    it('drops a suggestion asked for before it', async () => {
      const composer = await signedIn()
      let answer
      vi.spyOn(useRhizome(), 'suggest').mockImplementation(() => new Promise((resolve) => { answer = resolve }))
      const pending = composer.suggest()
      composer.forgetAccount()
      answer({ type: 'question', verity: 0.9 })
      await pending
      expect(composer.draft).toEqual(DEFAULTS)
    })

    it('drops a distillation asked for before it', async () => {
      const composer = await signedIn()
      let answer
      vi.spyOn(useRhizome(), 'distill').mockImplementation(() => new Promise((resolve) => { answer = resolve }))
      composer.update({ thought: 'Private text. More.' })
      const pending = composer.distill()
      composer.forgetAccount()
      answer({ thoughts: [{ thought: 'Private text.' }, { thought: 'More.' }] })
      await pending
      expect(texts(composer)).toEqual([''])
    })

    it('never queues a stake that failed after it, nor shows its error', async () => {
      const composer = await signedIn()
      composer.update({ thought: 'Alice\'s.' })
      vi.spyOn(useRhizome(), 'stake').mockImplementation(async () => {
        composer.forgetAccount()
        throw new RhizomeError('network', { message: 'offline' })
      })
      expect(await composer.stakeOne()).toBeNull()
      expect(composer.fieldErrors).toEqual({})
      expect(composer.staking).toBe(false)
      expect(useOutboxStore().items).toEqual([])
    })

    it('stops staking several: no later thought is staked or queued', async () => {
      const composer = await signedIn()
      writeThoughts(composer, 'One. Two. Three.')
      const stake = vi.spyOn(useRhizome(), 'stake').mockImplementation(async (payload) => {
        if (payload.thought === 'Two.') {
          composer.forgetAccount()
          throw new RhizomeError('network', { message: 'offline' })
        }
        return { id: 9, thought: payload.thought }
      })
      const result = await composer.stakeAll()
      expect(result).toEqual({ staked: [{ id: 9, thought: 'One.' }], queued: 0, failed: null })
      expect(stake).toHaveBeenCalledTimes(2)
      expect(texts(composer)).toEqual([''])
      expect(composer.staking).toBe(false)
      expect(useOutboxStore().items).toEqual([])
    })

    it('stops staking several after a thought that landed', async () => {
      const composer = await signedIn()
      writeThoughts(composer, 'One. Two.')
      const stake = vi.spyOn(useRhizome(), 'stake').mockImplementation(async (payload) => {
        composer.forgetAccount()
        return { id: 9, thought: payload.thought }
      })
      const result = await composer.stakeAll()
      expect(result).toEqual({ staked: [{ id: 9, thought: 'One.' }], queued: 0, failed: null })
      expect(stake).toHaveBeenCalledTimes(1)
    })
  })

  describe('stakeOne', () => {
    it('stakes the draft, resets it and clears the stored draft', async () => {
      const composer = await signedIn()
      const bodies = bodiesOf('/api/fourthought/stake')
      composer.update({ thought: 'The dam held.', valence: 0.4, references: [{ id: 1 }] })
      await getKV().set(KEYS.draft, { thought: 'The dam held.' })
      const entry = await composer.stakeOne()
      expect(entry).toMatchObject({ id: 4, thought: 'The dam held.', references: [1] })
      expect(bodies).toEqual([{
        thought: 'The dam held.', type: 'statement', domain: 'cognicism', verity: 0.5,
        valence: 0.4, tier: 'local', reply_to: null, references: [1]
      }])
      expect(composer.draft).toEqual(DEFAULTS)
      expect(composer.staking).toBe(false)
      expect(await getKV().get(KEYS.draft)).toBeUndefined()
    })

    it('stakes a given draft without touching the composer draft', async () => {
      const composer = await signedIn()
      composer.update({ thought: 'Mine.' })
      const entry = await composer.stakeOne({ ...DEFAULTS, thought: 'Other.' })
      expect(entry.thought).toBe('Other.')
      expect(composer.draft.thought).toBe('Mine.')
    })

    it('stakes once while a stake is out', async () => {
      const composer = await signedIn()
      composer.update({ thought: 'Once.' })
      const first = composer.stakeOne()
      expect(composer.staking).toBe(true)
      expect(await composer.stakeOne()).toBeNull()
      await first
      expect(rhizome.state.entries.filter((e) => e.thought === 'Once.')).toHaveLength(1)
    })

    it('Review Focus 2: shows a multi-claim rejection on the thought and keeps the draft', async () => {
      const composer = await signedIn()
      const bodies = bodiesOf('/api/fourthought/stake')
      const thought = 'The river rose. The town flooded.'
      composer.update({ thought })
      expect(await composer.stakeOne()).toBeNull()
      expect(composer.fieldErrors).toEqual({ thought: SINGLE_CLAIM_MESSAGE })
      expect(composer.draft.thought).toBe(thought)
      expect(composer.staking).toBe(false)
      await vi.waitFor(() => expect(bodies).toHaveLength(1))
    })

    it('drops the receipt after a validation rejection of a stake that carried one', async () => {
      const composer = await signedIn()
      fail('POST /api/fourthought/stake', 400, 'invalid IRIS assessment receipt')
      const bodies = bodiesOf('/api/fourthought/stake')
      composer.update({ thought: 'Receipted.', iris_assessment_receipt: 'stale' })
      await composer.stakeOne()
      expect(composer.fieldErrors).toEqual({ thought: 'invalid IRIS assessment receipt' })
      expect(composer.draft.iris_assessment_receipt).toBeNull()
      server.resetHandlers()
      expect(await composer.stakeOne()).toMatchObject({ thought: 'Receipted.' })
      await vi.waitFor(() => expect(bodies).toHaveLength(2))
      expect(bodies[0].iris_assessment_receipt).toBe('stale')
      expect(bodies[1]).not.toHaveProperty('iris_assessment_receipt')
    })

    it('keeps the receipt after a rejection that is not validation', async () => {
      const composer = await signedIn()
      fail('POST /api/fourthought/stake', 500, 'boom')
      composer.update({ thought: 'Receipted.', iris_assessment_receipt: 'r' })
      await composer.stakeOne()
      expect(composer.draft.iris_assessment_receipt).toBe('r')
    })

    it('shows forbidden on the form', async () => {
      const composer = await signedIn()
      fail('POST /api/fourthought/stake', 403, 'staking is not enabled for this account')
      composer.update({ thought: 'No access.' })
      await composer.stakeOne()
      expect(composer.fieldErrors).toEqual({ form: 'staking is not enabled for this account' })
      expect(composer.draft.thought).toBe('No access.')
    })

    it('Review Focus 1: an auth error expires the session and keeps the draft', async () => {
      const composer = await signedIn()
      const session = useSessionStore()
      const expire = vi.spyOn(session, 'expire')
      fail('POST /api/fourthought/stake', 401, 'log in to stake')
      composer.update({ thought: 'Keep me.' })
      expect(await composer.stakeOne()).toBeNull()
      expect(expire).toHaveBeenCalledTimes(1)
      expect(session.status).toBe('anonymous')
      expect(composer.draft.thought).toBe('Keep me.')
      expect(composer.staking).toBe(false)
    })

    it('shows a final csrf error on the form', async () => {
      const composer = await signedIn()
      fail('POST /api/fourthought/stake', 403, 'invalid CSRF token')
      composer.update({ thought: 'Token.' })
      await composer.stakeOne()
      expect(composer.fieldErrors).toEqual({ form: 'invalid CSRF token' })
    })

    it('shows other errors on the form', async () => {
      const composer = await signedIn()
      fail('POST /api/fourthought/stake', 500, 'boom')
      composer.update({ thought: 'Server.' })
      await composer.stakeOne()
      expect(composer.fieldErrors).toEqual({ form: 'boom' })
    })

    it('queues the exact payload on a network error and resets the draft', async () => {
      const composer = await signedIn()
      server.use(...rhizome({ 'POST /api/fourthought/stake': () => HttpResponse.error() }))
      composer.update({ thought: ' Offline. ', valence: 0.3, iris_assessment_receipt: 'r' })
      await getKV().set(KEYS.draft, { thought: 'Offline.' })
      expect(await composer.stakeOne()).toEqual({ queued: true })
      expect(composer.fieldErrors).toEqual({})
      expect(composer.draft).toEqual(DEFAULTS)
      expect(composer.staking).toBe(false)
      expect(await getKV().get(KEYS.draft)).toBeUndefined()
      const outbox = useOutboxStore()
      expect(outbox.items).toHaveLength(1)
      expect(outbox.items[0]).toMatchObject({
        kind: 'stake',
        state: 'queued',
        attempts: 1,
        speakerId: 'spk-alice',
        payload: {
          thought: 'Offline.', type: 'statement', domain: 'cognicism', verity: 0.5, valence: 0.3,
          tier: 'local', reply_to: null, references: []
        }
      })
      expect(outbox.items[0].payload).not.toHaveProperty('iris_assessment_receipt')
      expect((await getKV().get(KEYS.outbox))[0].payload.thought).toBe('Offline.')
    })

    it('a stake that landed before the network failed is not posted again', async () => {
      const composer = await signedIn()
      const stakes = bodiesOf('/api/fourthought/stake')
      server.use(...rhizome({
        'POST /api/fourthought/stake': async ({ request }) => {
          const { thought } = await request.json()
          rhizome.state.entries.push({ ...rhizome.state.entries[0], id: 30, thought, timestamp: new Date().toISOString() })
          return HttpResponse.error()
        }
      }))
      composer.update({ thought: 'Landed.' })
      expect(await composer.stakeOne()).toEqual({ queued: true })
      server.resetHandlers()
      await useOutboxStore().flush()
      await vi.waitFor(() => expect(stakes).toHaveLength(1))
      expect(rhizome.state.entries.filter((e) => e.thought === 'Landed.')).toHaveLength(1)
      expect(useOutboxStore().items).toEqual([])
    })

    it('queues with no attempts when the transport knew it was offline', async () => {
      const composer = await signedIn()
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      composer.update({ thought: 'Unsent.' })
      await composer.stakeOne()
      expect(useOutboxStore().items[0].attempts).toBe(0)
    })

    it('counts an attempt for any network error not flagged unsent, whatever its message', async () => {
      const composer = await signedIn()
      vi.spyOn(useRhizome(), 'stake').mockRejectedValueOnce(new RhizomeError('network', { message: 'offline' }))
      composer.update({ thought: 'Maybe sent.' })
      await composer.stakeOne()
      expect(useOutboxStore().items[0].attempts).toBe(1)
    })

    it('queues a given draft without resetting the composer draft', async () => {
      const composer = await signedIn()
      vi.spyOn(useRhizome(), 'stake').mockRejectedValue(new RhizomeError('network', { message: 'offline' }))
      composer.update({ thought: 'Mine.' })
      expect(await composer.stakeOne({ ...DEFAULTS, thought: 'Other.' })).toEqual({ queued: true })
      expect(composer.draft.thought).toBe('Mine.')
      expect(useOutboxStore().items[0].payload.thought).toBe('Other.')
    })

    it('never resends the draft as the account applied while its POST was out', async () => {
      const composer = await signedIn()
      const session = useSessionStore()
      rhizome.state.accounts.find((a) => a.account.login_name === 'reader').access.stake = true
      const tokens = []
      server.events.on('request:start', ({ request }) => {
        if (new URL(request.url).pathname === '/api/fourthought/stake') tokens.push(request.headers.get('X-Rhizome-CSRF'))
      })
      let release = null
      server.use(http.post(NODE + '/api/fourthought/stake', () => {
        if (release) return undefined
        return new Promise((resolve) => {
          release = () => resolve(undefined)
        })
      }))
      composer.update({ thought: 'Alice only.' })
      const staking = composer.stakeOne()
      await vi.waitFor(() => expect(release).toBeTypeOf('function'))
      const reader = rhizome.signIn('reader')
      await session.revalidate()
      expect(session.displayName).toBe('Reader')
      release()
      expect(await staking).toBeNull()
      expect(tokens).toHaveLength(1)
      expect(tokens).not.toContain(reader.csrf_token)
      expect(rhizome.state.entries.some((e) => e.thought === 'Alice only.')).toBe(false)
      expect(composer.draft.thought).toBe('Alice only.')
      expect(useOutboxStore().items).toEqual([])
    })

    it('keeps the draft and shows the error when there is no speaker to queue it under', async () => {
      const composer = await signedIn()
      useSessionStore().expire()
      vi.spyOn(useRhizome(), 'stake').mockRejectedValue(new RhizomeError('network', { message: 'offline' }))
      composer.update({ thought: 'Nobody.' })
      expect(await composer.stakeOne()).toBeNull()
      expect(composer.fieldErrors).toEqual({ form: 'offline' })
      expect(composer.draft.thought).toBe('Nobody.')
      expect(useOutboxStore().items).toEqual([])
    })

    it('keeps the draft and shows the error when the outbox cannot be read', async () => {
      const composer = await signedIn()
      vi.spyOn(useRhizome(), 'stake').mockRejectedValue(new RhizomeError('network', { message: 'Failed to fetch' }))
      vi.spyOn(getKV(), 'get').mockRejectedValue(new Error('storage gone'))
      composer.update({ thought: 'Unsaved.' })
      expect(await composer.stakeOne()).toBeNull()
      expect(composer.fieldErrors).toEqual({ form: 'Failed to fetch' })
      expect(composer.draft.thought).toBe('Unsaved.')
      expect(useOutboxStore().items).toEqual([])
    })

    it('Review Focus 2: never queues a validation rejection', async () => {
      const composer = await signedIn()
      composer.update({ thought: 'The river rose. The town flooded.' })
      expect(await composer.stakeOne()).toBeNull()
      expect(useOutboxStore().items).toEqual([])
      expect(await getKV().get(KEYS.outbox)).toBeUndefined()
    })

    it('does not queue other failures', async () => {
      const composer = await signedIn()
      fail('POST /api/fourthought/stake', 500, 'boom')
      composer.update({ thought: 'Server.' })
      await composer.stakeOne()
      expect(useOutboxStore().items).toEqual([])
    })

    it('Review Focus 5: a reply to a peer thought sends reply_to and peer_id', async () => {
      const composer = await signedIn()
      const bodies = bodiesOf('/api/fourthought/stake')
      composer.setReplyTarget({ id: 'fourthought:stake:abc', remote: true, peer_id: 'rhizome:peer' })
      composer.update({ thought: 'I agree.' })
      await composer.stakeOne()
      expect(bodies[0]).toMatchObject({ reply_to: 'fourthought:stake:abc', peer_id: 'rhizome:peer' })
      expect(composer.replyTarget).toBeNull()
    })
  })

  describe('suggest', () => {
    it('sends tier and provided_type and applies the response', async () => {
      const composer = await signedIn()
      const bodies = bodiesOf('/api/fourthought/suggest')
      rhizome.state.suggestion = { ...rhizome.state.suggestion, domain: 'health', verity: 1.5 }
      composer.update({ thought: 'Rain helps crops.', tier: 'global', type: 'reflection' })
      await composer.suggest()
      expect(bodies).toEqual([{ thought: 'Rain helps crops.', tier: 'global', provided_type: 'reflection' }])
      expect(composer.draft).toMatchObject({
        type: 'reflection', domain: 'health', verity: 1, valence: 0.2, iris_assessment_receipt: 'receipt-1'
      })
      expect(composer.suggesting).toBe(false)
    })

    it("leaves a reply in its parent's domain", async () => {
      const composer = await signedIn()
      rhizome.state.suggestion = { ...rhizome.state.suggestion, domain: 'art' }
      composer.setReplyTarget({ id: 1, domain: 'health' })
      composer.update({ thought: 'Still sore.' })
      await composer.suggest()
      expect(composer.draft).toMatchObject({ domain: 'health', iris_assessment_receipt: 'receipt-1' })
    })

    it('keeps fields the response does not give validly', async () => {
      const composer = await signedIn()
      vi.spyOn(useRhizome(), 'suggest').mockResolvedValue({
        type: 'oracle', domain: 'astrology', verity: 'x', valence: null, iris_assessment_receipt: ''
      })
      composer.update({ thought: 'X.', domain: 'art', verity: 0.3, valence: 0.1 })
      await composer.suggest()
      expect(composer.draft).toMatchObject({ type: 'statement', domain: 'art', verity: 0.3, valence: 0.1, iris_assessment_receipt: null })
    })

    it('ignores a suggestion for text that has since changed', async () => {
      const composer = await signedIn()
      composer.update({ thought: 'First.', verity: 0.2 })
      const pending = composer.suggest()
      composer.update({ thought: 'Second.' })
      await pending
      expect(composer.draft).toMatchObject({ thought: 'Second.', verity: 0.2, valence: 0, iris_assessment_receipt: null })
      expect(composer.suggesting).toBe(false)
    })

    it('expires the session on auth', async () => {
      const composer = await signedIn()
      fail('POST /api/fourthought/suggest', 401, 'log in')
      composer.update({ thought: 'X.' })
      await composer.suggest()
      expect(composer.fieldErrors).toEqual({ form: 'log in' })
      expect(useSessionStore().status).toBe('anonymous')
    })

    it('is single-flight', async () => {
      const composer = await signedIn()
      const suggest = vi.spyOn(useRhizome(), 'suggest')
      composer.update({ thought: 'Once.' })
      const first = composer.suggest()
      await composer.suggest()
      await first
      expect(suggest).toHaveBeenCalledTimes(1)
    })

    it('shows an error on the form and leaves the draft', async () => {
      const composer = await signedIn()
      composer.update({ thought: 'Two. Claims.' })
      const before = { ...composer.draft }
      await composer.suggest()
      expect(composer.fieldErrors).toEqual({ form: SINGLE_CLAIM_MESSAGE })
      expect(composer.draft).toEqual(before)
    })
  })

  describe('distill', () => {
    it("puts Iris's thoughts in the draft's place, the draft first with its references", async () => {
      const composer = await signedIn()
      const bodies = bodiesOf('/api/fourthought/distill')
      composer.update({ tier: 'private', thought: 'The river rose. Will it flood?' })
      composer.addReference({ id: 2 })
      await composer.distill()
      expect(bodies).toEqual([{ text: 'The river rose. Will it flood?', tier: 'private' }])
      expect(texts(composer)).toEqual(['The river rose.', 'Will it flood?'])
      expect(composer.activeIndex).toBe(0)
      expect(composer.draft).toMatchObject({ type: 'statement', tier: 'private', references: [{ id: 2 }] })
      expect(composer.others[0]).toMatchObject({ type: 'question', references: [], error: null })
      expect(composer.distilling).toBe(false)
    })

    it("repairs invalid fields and keeps the composer's domain and tier", async () => {
      const composer = await signedIn()
      rhizome.state.distillation = [
        { thought: 'A.', type: 'oracle', domain: 'art', verity: 0.9, valence: -0.4, tier: 'global', iris_assessment_receipt: 'r' },
        { thought: 'B.', verity: 7 }
      ]
      composer.update({ thought: 'A. B.' })
      await composer.distill()
      expect(composer.draft).toMatchObject({ thought: 'A.', type: 'statement', domain: DEFAULTS.domain, tier: DEFAULTS.tier, verity: 0.9, valence: -0.4, iris_assessment_receipt: 'r' })
      expect(composer.others[0]).toMatchObject({ thought: 'B.', type: 'statement', verity: 1, valence: 0 })
    })

    it('keeps the thoughts around the draft', async () => {
      const composer = await signedIn()
      composer.update({ thought: 'First.' })
      composer.addThought()
      composer.update({ thought: 'Two. Three.' })
      composer.addThought()
      composer.update({ thought: 'Last.' })
      composer.focusThought(composer.others[1].key)
      await composer.distill()
      expect(texts(composer)).toEqual(['First.', 'Two.', 'Three.', 'Last.'])
      expect(composer.activeIndex).toBe(1)
    })

    it('drops an answer once the text has changed', async () => {
      const composer = await signedIn()
      let release
      vi.spyOn(useRhizome(), 'distill').mockReturnValue(new Promise((resolve) => { release = resolve }))
      composer.update({ thought: 'A. B.' })
      const pending = composer.distill()
      composer.update({ thought: 'Rewritten.' })
      release({ thoughts: [{ thought: 'A.' }, { thought: 'B.' }] })
      await pending
      expect(texts(composer)).toEqual(['Rewritten.'])
    })

    it('is single-flight, and asks nothing for an empty draft', async () => {
      const composer = await signedIn()
      const distill = vi.spyOn(useRhizome(), 'distill')
      await composer.distill()
      expect(distill).not.toHaveBeenCalled()
      composer.update({ thought: 'A.' })
      const first = composer.distill()
      await composer.distill()
      await first
      expect(distill).toHaveBeenCalledTimes(1)
    })

    it('expires the session on auth', async () => {
      const composer = await signedIn()
      fail('POST /api/fourthought/distill', 401, 'log in')
      composer.update({ thought: 'A.' })
      await composer.distill()
      expect(composer.fieldErrors).toEqual({ form: 'log in' })
      expect(useSessionStore().status).toBe('anonymous')
    })

    it('shows the local length limit on the form', async () => {
      const composer = await signedIn()
      composer.update({ thought: 'x'.repeat(50001) })
      await composer.distill()
      expect(composer.fieldErrors).toEqual({ form: 'text must be 50000 characters or fewer' })
      expect(composer.others).toEqual([])
      expect(composer.distilling).toBe(false)
    })
  })

  describe('the thoughts', () => {
    it('adds an empty thought after the draft, of its type, and edits it', async () => {
      const composer = await signedIn()
      composer.update({ thought: 'One.', type: 'prediction', verity: 0.8, domain: 'art' })
      composer.addThought()
      expect(texts(composer)).toEqual(['One.', ''])
      expect(composer.activeIndex).toBe(1)
      expect(composer.draft).toMatchObject({ thought: '', type: 'prediction', verity: 0.5, valence: 0, domain: 'art' })
      expect(composer.others[0]).toMatchObject({ thought: 'One.', type: 'prediction', verity: 0.8 })
      expect(composer.thoughtCount).toBe(2)
    })

    it('swaps another thought into the draft with its own fields and key', async () => {
      const composer = await signedIn()
      composer.update({ thought: 'One.', verity: 0.9 })
      composer.addReference({ id: 2 })
      const firstKey = composer.draftKey
      composer.addThought()
      composer.update({ thought: 'Two.', type: 'question', tier: 'global' })
      composer.focusThought(firstKey)
      expect(composer.draftKey).toBe(firstKey)
      expect(composer.activeIndex).toBe(0)
      expect(composer.draft).toMatchObject({ thought: 'One.', type: 'statement', verity: 0.9, references: [{ id: 2 }], tier: 'global' })
      expect(composer.others[0]).toMatchObject({ thought: 'Two.', type: 'question', references: [] })
      expect(texts(composer)).toEqual(['One.', 'Two.'])
    })

    it('removes another thought, the draft (editing its neighbour), or empties the last one', async () => {
      const composer = await signedIn()
      writeThoughts(composer, 'One. Two. Three.')
      composer.removeThought(composer.others[0].key)
      expect(texts(composer)).toEqual(['One.', 'Three.'])
      composer.removeThought(composer.draftKey)
      expect(texts(composer)).toEqual(['Three.'])
      expect(composer.draft.thought).toBe('Three.')
      composer.removeThought(composer.draftKey)
      expect(texts(composer)).toEqual([''])
    })

    it('moves a thought to a new place, still editing the same one', async () => {
      const composer = await signedIn()
      writeThoughts(composer, 'One. Two. Three.')
      const editing = composer.draftKey
      composer.moveThought(composer.others[1].key, 0)
      expect(texts(composer)).toEqual(['Three.', 'One.', 'Two.'])
      expect([composer.draftKey, composer.activeIndex]).toEqual([editing, 1])
      composer.moveThought(editing, 2)
      expect(texts(composer)).toEqual(['Three.', 'Two.', 'One.'])
      expect(composer.activeIndex).toBe(2)
      composer.moveThought(editing, 5)
      composer.moveThought(-1, 0)
      expect(texts(composer)).toEqual(['Three.', 'Two.', 'One.'])
    })

    it('splits the draft at its sentence ends, keeping its fields on each part', async () => {
      const composer = await signedIn()
      composer.update({ thought: 'One. Two? Three!', type: 'reflection', verity: 0.7, valence: 0.2 })
      composer.addReference({ id: 2 })
      composer.splitDraft()
      expect(texts(composer)).toEqual(['One.', 'Two?', 'Three!'])
      expect(composer.draft).toMatchObject({ references: [{ id: 2 }], type: 'reflection' })
      expect(composer.others.map((t) => [t.type, t.verity, t.valence, t.references])).toEqual([
        ['reflection', 0.7, 0.2, []],
        ['reflection', 0.7, 0.2, []]
      ])
      composer.update({ thought: 'Just one, really.' })
      composer.splitDraft()
      expect(composer.others).toHaveLength(2)
    })

    it('changes nothing while staking', async () => {
      const composer = await signedIn()
      writeThoughts(composer, 'One. Two.')
      composer.staking = true
      composer.addThought()
      composer.removeThought(composer.others[0].key)
      composer.focusThought(composer.others[0].key)
      expect(texts(composer)).toEqual(['One.', 'Two.'])
      expect(composer.activeIndex).toBe(0)
    })

    it('stores every thought with the draft and reads them back', async () => {
      const composer = await signedIn()
      composer.update({ thought: 'A.' })
      composer.addThought()
      composer.update({ thought: 'B.', type: 'question' })
      composer.flush()
      expect(await getKV().get(KEYS.draft)).toMatchObject({
        thought: 'B.',
        type: 'question',
        activeIndex: 1,
        others: [{ thought: 'A.', type: 'statement', verity: 0.5, valence: 0, references: [], mentions: [] }]
      })
      composer.forgetAccount()
      await composer.load()
      expect(texts(composer)).toEqual(['A.', 'B.'])
      expect(composer.activeIndex).toBe(1)
      expect(composer.draft.type).toBe('question')
    })
  })

  describe('stakeAll', () => {
    it('stakes every thought in order with the shared fields, then starts over', async () => {
      const composer = await signedIn()
      const bodies = bodiesOf('/api/fourthought/stake')
      writeThoughts(composer, 'One. Two. Three.')
      composer.update({ domain: 'art', tier: 'global' })
      composer.focusThought(composer.others[0].key)
      const { staked, queued, failed } = await composer.stakeAll()
      expect(staked.map((e) => e.thought)).toEqual(['One.', 'Two.', 'Three.'])
      expect(bodies.map((b) => [b.thought, b.domain, b.tier])).toEqual([
        ['One.', 'art', 'global'], ['Two.', 'art', 'global'], ['Three.', 'art', 'global']
      ])
      expect([queued, failed]).toEqual([0, null])
      expect(texts(composer)).toEqual([''])
      expect(composer.staking).toBe(false)
    })

    it('stops at the first error, editing that thought with the rest after it', async () => {
      const composer = await signedIn()
      composer.update({ thought: 'One.' })
      composer.addThought()
      composer.update({ thought: 'Two. Three.' })
      composer.addThought()
      composer.update({ thought: 'Four.' })
      const { staked, failed } = await composer.stakeAll()
      expect(staked.map((e) => e.thought)).toEqual(['One.'])
      expect(failed).toMatchObject({ thought: 'Two. Three.' })
      expect(texts(composer)).toEqual(['Two. Three.', 'Four.'])
      expect(composer.activeIndex).toBe(0)
      expect(composer.fieldErrors).toEqual({ thought: SINGLE_CLAIM_MESSAGE })
    })

    it("drops a failing thought's receipt after a validation rejection", async () => {
      const composer = await signedIn()
      rhizome.state.distillation = [{ thought: 'The river rose. The town flooded.', iris_assessment_receipt: 'r' }, { thought: 'Fine.' }]
      composer.update({ thought: 'x. y.' })
      await composer.distill()
      expect(composer.draft.iris_assessment_receipt).toBe('r')
      await composer.stakeAll()
      expect(composer.draft).toMatchObject({ thought: 'The river rose. The town flooded.', iris_assessment_receipt: null })
    })

    it('stakes once while a stake is out', async () => {
      const composer = await signedIn()
      writeThoughts(composer, 'One. Two.')
      const first = composer.stakeAll()
      expect(await composer.stakeAll()).toEqual({ staked: [], queued: 0, failed: null })
      await first
    })

    it('expires the session on auth and keeps the thought', async () => {
      const composer = await signedIn()
      writeThoughts(composer, 'One. Two.')
      fail('POST /api/fourthought/stake', 401, 'log in to stake')
      const { failed } = await composer.stakeAll()
      expect(failed).toMatchObject({ thought: 'One.' })
      expect(composer.fieldErrors).toEqual({ form: 'log in to stake' })
      expect(useSessionStore().status).toBe('anonymous')
    })

    it('queues a thought that fails offline and goes on', async () => {
      const composer = await signedIn()
      writeThoughts(composer, 'One. Two. Three.')
      const stake = useRhizome().stake
      vi.spyOn(useRhizome(), 'stake').mockImplementation((payload) =>
        payload.thought === 'Two.' ? Promise.reject(new RhizomeError('network', { message: 'offline' })) : stake(payload))
      const result = await composer.stakeAll()
      expect(result.staked.map((e) => e.thought)).toEqual(['One.', 'Three.'])
      expect(result.queued).toBe(1)
      expect(result.failed).toBeNull()
      expect(texts(composer)).toEqual([''])
      expect(useOutboxStore().items.map((i) => i.payload.thought)).toEqual(['Two.'])
    })

    it('keeps a thought that could not be queued and stops', async () => {
      const composer = await signedIn()
      writeThoughts(composer, 'One. Two. Three.')
      const stake = useRhizome().stake
      vi.spyOn(useRhizome(), 'stake').mockImplementation((payload) =>
        payload.thought === 'Two.' ? Promise.reject(new RhizomeError('network', { message: 'Failed to fetch' })) : stake(payload))
      vi.spyOn(getKV(), 'get').mockRejectedValue(new Error('storage gone'))
      const result = await composer.stakeAll()
      expect(result.staked.map((e) => e.thought)).toEqual(['One.'])
      expect(result.queued).toBe(0)
      expect(result.failed).toMatchObject({ thought: 'Two.' })
      expect(composer.fieldErrors).toEqual({ form: 'Failed to fetch' })
      expect(texts(composer)).toEqual(['Two.', 'Three.'])
      expect(useOutboxStore().items).toEqual([])
    })

    it('Review Focus 2: never queues a thought rejected as more than one claim', async () => {
      const composer = await signedIn()
      composer.update({ thought: 'Two. Three.' })
      composer.addThought()
      composer.update({ thought: 'Four.' })
      const result = await composer.stakeAll()
      expect(result).toMatchObject({ queued: 0, failed: { thought: 'Two. Three.' } })
      expect(useOutboxStore().items).toEqual([])
    })
  })
})

describe('mentions', () => {
  it('remembers each speaker a thought names once, dropping those whose names left the text', async () => {
    const composer = await signedIn()
    const bob = { node_id: 'rhizome:home', speaker_id: 'spk-bob', name: 'Bob' }
    const cara = { node_id: 'rhizome:home', speaker_id: 'spk-cara', name: 'Cara' }
    const carol = { node_id: 'peer-1', speaker_id: 'src-carol', name: 'Carol' }
    composer.addMention(bob, 'Ask @Bob')
    composer.addMention(carol, 'Ask @Bob and @Carol')
    composer.addMention(cara, 'Ask @Bob and @Carol and @Cara')
    composer.addMention({ ...bob, name: 'Bobby' }, 'Ask @Bobby and @Carol')
    expect(composer.draft.thought).toBe('Ask @Bobby and @Carol')
    expect(composer.draft.mentions).toEqual([carol, { ...bob, name: 'Bobby' }])
  })
})

describe('the Iris review switch', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('is on unless turned off, also when storage cannot be read', () => {
    expect(useComposerStore().irisReview).toBe(false)
    globalThis.localStorage.removeItem('fourthought-iris-review')
    setActivePinia(createPinia())
    expect(useComposerStore().irisReview).toBe(true)
    vi.stubGlobal('localStorage', { getItem () { throw new Error('denied') } })
    setActivePinia(createPinia())
    expect(useComposerStore().irisReview).toBe(true)
  })

  it('remembers the choice, and still takes it when storage cannot be written', () => {
    const composer = useComposerStore()
    composer.setIrisReview(true)
    expect(composer.irisReview).toBe(true)
    expect(globalThis.localStorage.getItem('fourthought-iris-review')).toBe('1')
    composer.setIrisReview(0)
    expect(composer.irisReview).toBe(false)
    expect(globalThis.localStorage.getItem('fourthought-iris-review')).toBe('0')
    vi.stubGlobal('localStorage', { setItem () { throw new Error('quota') } })
    composer.setIrisReview(true)
    expect(composer.irisReview).toBe(true)
  })
})

describe('review', () => {
  it("resolves the draft's own labels beside Iris's, leaving the draft as it is", async () => {
    const composer = await signedIn()
    const bodies = bodiesOf('/api/fourthought/suggest')
    rhizome.state.suggestion = { ...rhizome.state.suggestion, type: 'prediction', verity: 1.5, valence: -2 }
    composer.update({ thought: 'Rain will come.', tier: 'global', domain: 'art', verity: 0.3, valence: 0.1 })
    const before = { ...composer.draft }
    const pending = composer.review()
    expect(composer.reviewing).toBe(true)
    const result = await pending
    const mine = { type: 'statement', domain: 'art', tier: 'global', verity: 0.3, valence: 0.1 }
    expect(result).toEqual({
      mine,
      iris: { ...mine, type: 'statement', verity: 1, valence: -1 },
      reason: 'It asserts a claim.',
      receipt: 'receipt-1'
    })
    expect(bodies).toEqual([{ thought: 'Rain will come.', tier: 'global', provided_type: 'statement' }])
    expect(composer.draft).toEqual(before)
    expect(composer.reviewing).toBe(false)
  })

  it("keeps the draft's labels where Iris gives none validly", async () => {
    const composer = await signedIn()
    vi.spyOn(useRhizome(), 'suggest').mockResolvedValue({ type: 'oracle', verity: 'x', valence: null, type_reason: 7, iris_assessment_receipt: '' })
    composer.update({ thought: 'X.', type: 'question', verity: 0.3, valence: 0.1 })
    const { mine, iris, reason, receipt } = await composer.review()
    expect(iris).toEqual(mine)
    expect([reason, receipt]).toEqual(['', null])
  })

  it('asks once while a review is out', async () => {
    const composer = await signedIn()
    const suggest = vi.spyOn(useRhizome(), 'suggest')
    composer.update({ thought: 'Once.' })
    const first = composer.review()
    expect(await composer.review()).toBeNull()
    expect(await first).toMatchObject({ reason: 'It asserts a claim.' })
    expect(suggest).toHaveBeenCalledTimes(1)
  })

  it('resolves null once the text has changed', async () => {
    const composer = await signedIn()
    composer.update({ thought: 'First.' })
    const pending = composer.review()
    composer.update({ thought: 'Second.' })
    expect(await pending).toBeNull()
    expect(composer.reviewing).toBe(false)
  })

  it('resolves null after a clear, leaving the next review free to run', async () => {
    const composer = await signedIn()
    composer.update({ thought: 'First.' })
    const pending = composer.review()
    await composer.clear()
    composer.update({ thought: 'First.' })
    const next = composer.review()
    expect(await pending).toBeNull()
    expect(composer.reviewing).toBe(true)
    expect(await next).toMatchObject({ reason: 'It asserts a claim.' })
    expect(composer.reviewing).toBe(false)
  })

  it("rejects with the node's error, and expires the session on auth", async () => {
    const composer = await signedIn()
    composer.update({ thought: 'Two. Claims.' })
    await expect(composer.review()).rejects.toMatchObject({ kind: 'validation', message: SINGLE_CLAIM_MESSAGE })
    expect(composer.reviewing).toBe(false)
    expect(useSessionStore().status).toBe('authenticated')
    fail('POST /api/fourthought/suggest', 401, 'log in')
    composer.update({ thought: 'X.' })
    await expect(composer.review()).rejects.toMatchObject({ kind: 'auth' })
    expect(useSessionStore().status).toBe('anonymous')
  })
})

describe('saving and taking the draft from another page', () => {
  it('stores nothing on flush without an edit waiting', async () => {
    const composer = await signedIn()
    const set = vi.spyOn(getKV(), 'set')
    composer.flush()
    expect(set).not.toHaveBeenCalled()
  })

  it('stores nothing once the session that edited it has ended here', async () => {
    const composer = await signedIn()
    const set = vi.spyOn(getKV(), 'set')
    persistTimers()
    composer.update({ thought: 'Mine.' })
    useSessionStore().forgetLocal()
    await vi.advanceTimersByTimeAsync(500)
    expect(set).not.toHaveBeenCalled()
  })

  it('stores nothing on flush once the session that edited it has ended here', async () => {
    const composer = await signedIn()
    const set = vi.spyOn(getKV(), 'set')
    persistTimers()
    composer.update({ thought: 'Mine.' })
    useSessionStore().forgetLocal()
    composer.flush()
    await vi.advanceTimersByTimeAsync(500)
    expect(set).not.toHaveBeenCalled()
  })

  it('keeps the draft when another page removes it while no one is signed in here', async () => {
    const composer = await signedIn()
    await getKV().set(KEYS.draft, own({ thought: 'From the popup.' }))
    await vi.waitFor(() => expect(composer.draft.thought).toBe('From the popup.'))
    useSessionStore().forgetLocal()
    await getKV().remove(KEYS.draft)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(composer.draft.thought).toBe('From the popup.')
  })

  it("takes the thoughts it cites and what it answers from another page's draft", async () => {
    const composer = await signedIn()
    await getKV().set(KEYS.draft, own({ thought: 'A reply.', reply_to: 2, references: [{ id: 3 }, null, { id: 'not a thought' }] }))
    await vi.waitFor(() => expect(composer.draft.thought).toBe('A reply.'))
    expect(composer.draft.references).toEqual([{ id: 3 }])
    expect(composer.replyTarget).toEqual({ id: 2, thought: '', speaker: '' })
    composer.replyTarget = { id: 2, thought: 'The parent.', speaker: 'Alice' }
    await getKV().set(KEYS.draft, own({ thought: 'A reply, edited.', reply_to: 2 }))
    await vi.waitFor(() => expect(composer.draft.thought).toBe('A reply, edited.'))
    expect(composer.replyTarget).toEqual({ id: 2, thought: 'The parent.', speaker: 'Alice' })
    await getKV().set(KEYS.draft, own({ thought: 'A reply to another.', reply_to: 4 }))
    await vi.waitFor(() => expect(composer.replyTarget).toEqual({ id: 4, thought: '', speaker: '' }))
    await getKV().set(KEYS.draft, own({ thought: 'No reply.' }))
    await vi.waitFor(() => expect(composer.replyTarget).toBeNull())
  })
})

describe('editing several thoughts', () => {
  it('edits nothing for a key it does not hold', async () => {
    const composer = await signedIn()
    writeThoughts(composer, 'One. Two.')
    composer.focusThought(-1)
    composer.removeThought(-1)
    expect(texts(composer)).toEqual(['One.', 'Two.'])
    expect(composer.activeIndex).toBe(0)
  })

  it('keeps editing the same thought when one before it is removed', async () => {
    const composer = await signedIn()
    writeThoughts(composer, 'One. Two. Three.')
    composer.focusThought(composer.others[1].key)
    expect(composer.draft.thought).toBe('Three.')
    composer.removeThought(composer.others[0].key)
    expect(texts(composer)).toEqual(['Two.', 'Three.'])
    expect(composer.activeIndex).toBe(1)
    expect(composer.draft.thought).toBe('Three.')
  })

  it('neither moves nor splits a thought while staking', async () => {
    const composer = await signedIn()
    writeThoughts(composer, 'One. Two.')
    composer.update({ thought: 'One. More.' })
    composer.staking = true
    composer.moveThought(composer.others[0].key, 0)
    composer.splitDraft()
    expect(texts(composer)).toEqual(['One. More.', 'Two.'])
  })
})
