/**
 * An in-memory `BroadcastChannel`: a message posted on one instance reaches
 * every other open instance with the same name, synchronously, as
 * `{ data }`. `FakeBroadcastChannel.posted` lists every `{ name, data }`
 * posted; `reset()` forgets all instances and posts.
 */
export class FakeBroadcastChannel {
  static open = []
  static posted = []

  static reset () {
    FakeBroadcastChannel.open = []
    FakeBroadcastChannel.posted = []
  }

  constructor (name) {
    this.name = name
    this.listeners = new Set()
    FakeBroadcastChannel.open.push(this)
  }

  postMessage (data) {
    FakeBroadcastChannel.posted.push({ name: this.name, data })
    for (const other of FakeBroadcastChannel.open) {
      if (other !== this && other.name === this.name) other.listeners.forEach((fn) => fn({ data }))
    }
  }

  addEventListener (type, fn) {
    if (type === 'message') this.listeners.add(fn)
  }

  removeEventListener (type, fn) {
    if (type === 'message') this.listeners.delete(fn)
  }

  close () {
    FakeBroadcastChannel.open = FakeBroadcastChannel.open.filter((c) => c !== this)
  }
}

/** Posts `data` on `name` as another tab would. */
export function postFromAnotherTab (name, data) {
  const other = new FakeBroadcastChannel(name)
  other.postMessage(data)
  other.close()
}
