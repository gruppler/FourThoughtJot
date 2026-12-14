import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { useRhizome } from 'src/services/rhizome/index.js'

export const POLL_MS = 10000

const HIDDEN = new Set(['dismissed', 'completed'])

/**
 * The speaker's notifications from `GET /api/feedback`: feedback requests
 * sent to them, replies and votes on their thoughts (`incoming`, with an
 * `unread` count), and the requests they sent (`outgoing`). Dismissed and
 * completed items are not shown; Rhizome completes a request itself once
 * the requested vote or reply is staked.
 *
 * `start()` reads at once and then every `POLL_MS` while the page is
 * visible, one read at a time; `stop()` ends that. A read started before a
 * `reset()` applies nothing.
 */
/** The key of the thought a notification is about, or null without one. */
export const previewKey = (item) =>
  item?.target?.thought ? `${item.target.node_id ?? ''}|${item.target.thought}` : null

export const useNotificationsStore = defineStore('notifications', () => {
  const incoming = ref([])
  const outgoing = ref([])
  const unread = ref(0)
  const loaded = ref(false)
  const error = ref(null)

  let epoch = 0
  let timer = null
  let inFlight = null

  /**
   * The thoughts that requests ask about, by `previewKey(item)`: the entry,
   * `null` while it loads, or `false` when it could not be read.
   */
  const previews = ref({})

  const visible = computed(() => incoming.value.filter((item) => !HIDDEN.has(item.status)))

  function refresh () {
    if (inFlight) return inFlight
    const started = epoch
    inFlight = (async () => {
      try {
        const data = await useRhizome().notifications()
        if (started !== epoch) return
        incoming.value = Array.isArray(data.incoming) ? data.incoming : []
        outgoing.value = Array.isArray(data.outgoing) ? data.outgoing : []
        unread.value = Number(data.unread) || 0
        loaded.value = true
        error.value = null
      } catch (err) {
        if (started === epoch) error.value = err
      } finally {
        if (started === epoch) inFlight = null
      }
    })()
    return inFlight
  }

  const hidden = () => typeof document !== 'undefined' && document.hidden

  function start () {
    if (timer) return
    refresh()
    timer = setInterval(() => {
      if (!hidden()) refresh()
    }, POLL_MS)
  }

  function stop () {
    clearInterval(timer)
    timer = null
  }

  function patch (item) {
    const list = item.direction === 'out' ? outgoing : incoming
    list.value = list.value.map((old) => (old.id === item.id ? { ...old, ...item } : old))
  }

  /** Sets `item`'s status on the node (`read`, `dismissed` or `cleared`), then re-reads. */
  async function setStatus (item, status) {
    const started = epoch
    const before = item.status
    if (item.direction === 'in' && before === 'unread' && status !== 'unread') unread.value = Math.max(0, unread.value - 1)
    patch({ ...item, status })
    if (status === 'cleared') outgoing.value = outgoing.value.filter((old) => old.id !== item.id)
    try {
      const updated = await useRhizome().setNotificationStatus(item.id, status)
      if (started === epoch && updated?.id) patch(updated)
    } catch (err) {
      if (started === epoch) error.value = err
    }
    if (started === epoch) await refresh()
  }

  /** What opening `item` marks it: a reply or vote is done with, a request is read. */
  const openStatus = (item) => (['reply', 'vote', 'mention'].includes(item.event) ? 'dismissed' : 'read')

  /**
   * Reads the thought `item` asks about, once, from this node or, when its
   * node is in `peerIds`, through that peer. Never rejects.
   */
  async function loadPreview (item, peerIds = []) {
    const key = previewKey(item)
    if (!key || key in previews.value) return
    const started = epoch
    previews.value[key] = null
    const { node_id: node, thought } = item.target
    try {
      const data = await useRhizome().thread(thought, peerIds.includes(node) ? node : undefined)
      if (started !== epoch) return
      const focus = String(data.focus_id)
      previews.value[key] = data.nodes.find((entry) => String(entry.id) === focus) ?? false
    } catch {
      if (started === epoch) previews.value[key] = false
    }
  }

  function reset () {
    epoch++
    previews.value = {}
    stop()
    inFlight = null
    incoming.value = []
    outgoing.value = []
    unread.value = 0
    loaded.value = false
    error.value = null
  }

  return { incoming, outgoing, unread, loaded, error, visible, previews, loadPreview, refresh, start, stop, setStatus, openStatus, reset }
})
