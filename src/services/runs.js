const POLL_MS = 1000

/**
 * The websocket address of run `id`, at `path` on this page's own origin, or
 * null where the page is not served by the node (the extension), which polls
 * instead: Rhizome takes `/ws/` only from its own origin.
 */
export function runSocketUrl (path, id) {
  if (process.env.MODE === 'bex' || typeof globalThis.WebSocket !== 'function') return null
  const { protocol, host } = window.location
  return `${protocol === 'https:' ? 'wss' : 'ws'}://${host}${path}${encodeURIComponent(id)}`
}

/** Resolves a run's result by asking `status()` once a second, as `followRun` does. */
async function pollRun ({ status, valid }) {
  for (;;) {
    const data = await status()
    if (!valid()) return null
    if (data.status === 'completed') return data.result ?? {}
    if (data.status === 'failed') throw { kind: 'server', message: data.error || 'The run failed' }
    if (data.status === 'cancelled') return null
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
    if (!valid()) return null
  }
}

/**
 * Follows an agent's run to its end and resolves its result: over the
 * websocket at `url` while it lasts, else by `status()`, which answers
 * `{ status, result, error }`. Resolves null for a run that was cancelled, or
 * once `valid()` is false; rejects with `{ kind, message }` for one that
 * failed. `onEvent` gets the run's other events, and `onSocket` the open
 * socket, then null when it is done with.
 */
export function followRun ({ url, status, valid, onEvent = () => {}, onSocket = () => {} }) {
  if (!url) return pollRun({ status, valid })
  return new Promise((resolve, reject) => {
    let settled = false
    const ws = new globalThis.WebSocket(url)
    onSocket(ws)
    const settle = (fn, value) => {
      if (settled) return
      settled = true
      onSocket(null, ws)
      try { ws.close() } catch {}
      fn(value)
    }
    ws.onmessage = (message) => {
      if (!valid()) return settle(resolve, null)
      let event
      try { event = JSON.parse(message.data) } catch { return }
      if (event.type === 'completed') settle(resolve, event.result ?? {})
      else if (event.type === 'failed') settle(reject, { kind: 'server', message: event.error || 'The run failed' })
      else if (event.type === 'cancelled') settle(resolve, null)
      else onEvent(event)
    }
    // A refused or dropped socket leaves the run going on the server.
    const fallback = () => {
      if (settled) return
      settled = true
      onSocket(null, ws)
      pollRun({ status, valid }).then(resolve, reject)
    }
    ws.onerror = fallback
    ws.onclose = fallback
  })
}
