import { describe, expect, it } from 'vitest'

describe('the Animation fake (test/fakes/animation.js)', () => {
  it('lets an animation be cancelled with no one waiting on it, and still rejects `finished` for one who is', async () => {
    expect(globalThis.Animation.prototype.cancel.__handlesFinished).toBe(true)
    const el = document.createElement('div')
    document.body.append(el)
    const animation = el.animate([{ height: '0px' }, { height: '10px' }], { duration: 1000 })
    const finished = animation.finished
    animation.cancel()
    await expect(finished).rejects.toMatchObject({ name: 'AbortError' })
    el.remove()
  })
})
