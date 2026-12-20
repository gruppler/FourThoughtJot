// happy-dom's Animation.cancel() rejects the `finished` promise, as the Web
// Animations spec says, but leaves the rejection unhandled, where the spec
// marks it handled: a browser reports nothing when an animation is cancelled
// with no one waiting on it. Quasar's slide transitions cancel theirs on
// unmount, which Vitest then reported as an unhandled AbortError.
const Animation = globalThis.Animation

if (Animation && !Animation.prototype.cancel.__handlesFinished) {
  const cancel = Animation.prototype.cancel
  Animation.prototype.cancel = function (...args) {
    this.finished?.catch?.(() => {})
    return cancel.apply(this, args)
  }
  Animation.prototype.cancel.__handlesFinished = true
}
