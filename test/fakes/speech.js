import { vi } from 'vitest'

/**
 * A stand-in for on-device speech recognition: `available` and `install` are
 * mocks, `engines` holds each recognition made, and `hear(...words)` gives the
 * latest its results (`[text, isFinal]` each).
 */
export function fakeSpeech () {
  const engines = []
  class Recognition {
    constructor () {
      engines.push(this)
      this.start = vi.fn()
      // The browser ends it soon after it is asked to.
      this.stop = vi.fn(() => this.onend())
      this.abort = vi.fn()
    }

    get processLocally () { return this.local }
    set processLocally (value) { this.local = value }
  }
  Recognition.available = vi.fn(async () => 'available')
  Recognition.install = vi.fn(async () => true)
  vi.stubGlobal('isSecureContext', true)
  vi.stubGlobal('SpeechRecognition', Recognition)
  const hear = (...said) => engines.at(-1).onresult({
    resultIndex: 0,
    results: said.map(([transcript, isFinal]) => Object.assign([{ transcript }], { isFinal }))
  })
  return { Recognition, engines, hear }
}
