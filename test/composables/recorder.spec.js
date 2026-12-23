import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { fakeSpeech } from '../fakes/speech.js'
import { useSessionStore } from 'src/stores/session.js'
import * as updates from 'src/services/app-update.js'
import { STOP_WAIT_MS, canRecord, useRecorder } from 'src/composables/recorder.js'

let speech, scope, save

beforeEach(async () => {
  atNodeOrigin()
  speech = fakeSpeech()
  save = vi.fn(async () => true)
  rhizome.signIn('alice')
  await useSessionStore().init()
})
afterEach(async () => {
  scope?.stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  sessionStorage.clear()
  await resetApp()
})

function recorder (options = {}) {
  scope?.stop()
  scope = effectScope()
  return scope.run(() => useRecorder({ save, ...options }))
}

describe('canRecord', () => {
  it('needs recognition on the device, on a secure page', () => {
    expect(canRecord()).toBe(true)
    vi.stubGlobal('isSecureContext', false)
    expect(canRecord()).toBe(false)
    vi.stubGlobal('isSecureContext', true)
    vi.stubGlobal('SpeechRecognition', class {})
    expect(canRecord()).toBe(false)
    vi.stubGlobal('SpeechRecognition', undefined)
    expect(canRecord()).toBe(false)
    vi.stubGlobal('webkitSpeechRecognition', speech.Recognition)
    expect(canRecord()).toBe(true)
  })
})

describe('useRecorder', () => {
  it('writes down what is said on this device, and saves all of it', async () => {
    const r = recorder({ lang: 'nl-NL' })
    await r.start()
    expect(speech.Recognition.available).toHaveBeenCalledWith({ langs: ['nl-NL'], processLocally: true })
    expect(speech.engines[0]).toMatchObject({ processLocally: true, lang: 'nl-NL', continuous: true, interimResults: true })
    expect(r.state.value).toBe('recording')
    speech.hear([' The river rose. ', true], ['and then', false])
    expect(r.words.value).toBe('The river rose.\nand then')
    r.stop()
    await vi.waitFor(() => expect(r.state.value).toBe('idle'))
    expect(save).toHaveBeenCalledExactlyOnceWith('The river rose.\nand then')
    expect(r.words.value).toBe('')
    expect(sessionStorage).toHaveLength(0)
  })

  it("uses the browser's language, or English", async () => {
    vi.spyOn(navigator, 'language', 'get').mockReturnValue('')
    await recorder().start()
    expect(speech.engines[0].lang).toBe('en-US')
  })

  it('goes on after a silence, and stops between two recognitions', async () => {
    vi.useFakeTimers()
    const r = recorder()
    await r.start()
    const [engine] = speech.engines
    speech.hear(['One.', true])
    engine.onerror({ error: 'no-speech' })
    engine.onend()
    vi.advanceTimersByTime(250)
    expect(engine.start).toHaveBeenCalledTimes(2)
    speech.hear(['Two.', true])
    engine.onend()
    r.stop()
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith('One.\nTwo.'))
    expect(engine.stop).not.toHaveBeenCalled()
  })

  it("stops when asked, even where the browser never says it has ended", async () => {
    vi.useFakeTimers()
    const r = recorder()
    await r.start()
    const [engine] = speech.engines
    engine.stop = vi.fn()
    speech.hear(['The river', false])
    r.stop()
    // At once for the speaker; the browser's last words may still come.
    expect(r.state.value).toBe('saving')
    expect(engine.stop).toHaveBeenCalled()
    speech.hear(['The river rose.', false])
    await vi.advanceTimersByTimeAsync(STOP_WAIT_MS)
    expect(engine.abort).toHaveBeenCalled()
    expect(save).toHaveBeenCalledExactlyOnceWith('The river rose.')
    expect(r.state.value).toBe('idle')
  })

  it('keeps its words when it cannot go on after a silence', async () => {
    vi.useFakeTimers()
    const r = recorder()
    await r.start()
    const [engine] = speech.engines
    speech.hear(['One', false])
    engine.start.mockImplementation(() => { throw new Error('InvalidStateError') })
    engine.onend()
    await vi.advanceTimersByTimeAsync(250)
    expect([r.state.value, r.problem.value, r.words.value]).toEqual(['draft', 'recordingStopped', 'One\n'])
  })

  it('keeps the words of one that broke off, to look over and save', async () => {
    const r = recorder()
    await r.start()
    speech.hear(['One.', true])
    speech.engines[0].onerror({ error: 'audio-capture' })
    speech.engines[0].onend()
    expect([r.state.value, r.problem.value, r.words.value]).toEqual(['draft', 'recordingStopped', 'One.\n'])
    expect(save).not.toHaveBeenCalled()
    r.edit('One, edited.')
    await r.keep()
    expect(save).toHaveBeenCalledWith('One, edited.')
    expect(r.state.value).toBe('idle')
  })

  it('says when the microphone is not allowed, or nothing was heard', async () => {
    const r = recorder()
    await r.start()
    speech.engines[0].onerror({ error: 'not-allowed' })
    speech.engines[0].onend()
    expect([r.state.value, r.problem.value]).toEqual(['idle', 'recordingNotAllowed'])
    await r.start()
    r.stop()
    expect([r.state.value, r.problem.value]).toEqual(['idle', 'recordingEmpty'])
    expect(save).not.toHaveBeenCalled()
  })

  it('keeps words that could not be saved, through a refresh, until they are discarded', async () => {
    save.mockResolvedValue(false)
    const r = recorder()
    await r.start()
    speech.hear(['One.', true])
    r.stop()
    await vi.waitFor(() => expect(r.state.value).toBe('draft'))
    const after = recorder()
    expect([after.state.value, after.words.value]).toEqual(['draft', 'One.\n'])
    after.discard()
    expect(recorder().state.value).toBe('idle')
  })

  it('shows a draft only to the speaker it is of', async () => {
    const r = recorder()
    await r.start()
    speech.hear(['One.', true])
    await useSessionStore().logout()
    expect([r.state.value, r.words.value]).toEqual(['idle', ''])
    expect(speech.engines[0].abort).toHaveBeenCalled()
    await useSessionStore().login('alice', 'correct horse battery')
    await vi.waitFor(() => expect(r.words.value).toBe('One.\n'))
  })

  it('works where the tab keeps nothing', async () => {
    vi.stubGlobal('sessionStorage', undefined)
    const r = recorder()
    await r.start()
    speech.hear(['One.', true])
    r.stop()
    await vi.waitFor(() => expect(save).toHaveBeenCalledWith('One.'))
  })

  it('downloads the language it needs, then records', async () => {
    speech.Recognition.available.mockResolvedValueOnce('downloadable')
    const r = recorder()
    await r.start()
    expect(r.state.value).toBe('needs-pack')
    speech.Recognition.install.mockResolvedValueOnce(false)
    await r.install()
    expect([r.state.value, r.writing.value, r.problem.value]).toEqual(['draft', true, 'recordingPackFailed'])
    r.discard()
    speech.Recognition.available.mockResolvedValueOnce('downloadable')
    await r.start()
    speech.Recognition.install.mockRejectedValueOnce(new Error('offline'))
    await r.install()
    expect([r.state.value, r.writing.value]).toEqual(['draft', true])
    r.discard()
    speech.Recognition.available.mockResolvedValueOnce('downloadable')
    await r.start()
    await r.install()
    expect([r.state.value, r.problem.value]).toEqual(['recording', null])
  })

  it('leaves the words to the keyboard when the language cannot be recognised here', async () => {
    speech.Recognition.available.mockResolvedValueOnce('unavailable')
    const r = recorder()
    await r.start()
    expect([r.state.value, r.writing.value, r.problem.value]).toEqual(['draft', true, null])
  })

  it('leaves the words to the keyboard where the browser recognises none, holding an update back only for words', async () => {
    vi.stubGlobal('SpeechRecognition', undefined)
    const hold = vi.spyOn(updates, 'holdUpdate')
    const r = recorder()
    await r.start()
    expect([r.state.value, r.writing.value]).toEqual(['draft', true])
    expect(hold).not.toHaveBeenCalledWith('chat-recording', true)
    r.edit('The river rose.')
    expect(hold).toHaveBeenLastCalledWith('chat-recording', true)
    // Kept through a refresh.
    expect(recorder().words.value).toBe('The river rose.')
    r.edit('The river rose.')
    await r.keep()
    expect(save).toHaveBeenCalledExactlyOnceWith('The river rose.')
    expect([r.state.value, r.writing.value]).toEqual(['idle', false])
  })

  it('does not record once called off', async () => {
    const r = recorder()
    const starting = r.start()
    expect(r.busy.value).toBe(true)
    r.discard()
    await starting
    const installing = r.install()
    r.discard()
    await installing
    expect([r.state.value, speech.engines]).toEqual(['idle', []])
  })
})
