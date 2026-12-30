import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useFeedStore } from 'src/stores/feed.js'
import { useFeedPositionStore } from 'src/stores/feed-position.js'
import { activityOf } from 'src/utils/merge-feeds.js'
import { anchorOf, barBottom } from 'src/utils/scroll-anchor.js'

/** How many more pages Continue may load to reach the place. */
export const MAX_CONTINUE_PAGES = 20
/** The place is saved once scrolling has rested this long. */
export const REST_MS = 1000

const items = () => [...document.querySelectorAll('[data-entry-id]')]
const idOf = (el) => el.dataset.entryId

/**
 * What is new in the unfiltered feed since the account last caught up with
 * it, and the way back to where it was, on whatever device that was.
 *
 * A first page that loads takes the account's position as the visit's start
 * (`feed.startVisit`), which draws the line under what is new. The reader has
 * caught up once they come down to that line, not by opening the feed, nor by
 * skipping past the line: then only by going back up through it all.
 * `offered` is true while there is something new and the place they left is
 * still further down; `resume()` goes there.
 *
 * `bar` is the sticky filter bar's element ref, `restoring` whether the feed
 * is being put back at a place of its own.
 */
export function useFeedVisit ({ bar, restoring }) {
  const feed = useFeedStore()
  const position = useFeedPositionStore()
  // Where the account was when this visit began: scrolling moves the saved one.
  const left = ref(null)
  const below = ref(false)
  const resuming = ref(false)
  let ready = false
  let skipped = null
  let scrolled = false
  let rest = null
  let gone = false
  let run = 0

  const viewTop = () => barBottom(bar.value?.$el ?? bar.value)
  const elementOf = (id) => items().find((el) => idOf(el) === String(id))
  /** The first thought at or past the place, or undefined while it is not loaded. */
  const target = () => feed.entries.find((entry) => activityOf(entry) <= left.value)

  const offered = computed(() => feed.unfiltered && feed.news.count > 0 && !feed.caughtUp && left.value !== null && below.value)

  function look () {
    if (gone || !ready || resuming.value || restoring.value || feed.loading || feed.offline || !feed.unfiltered || !feed.ids.length) return
    if (document.visibilityState === 'hidden') return
    const goal = target()
    const goalEl = goal && elementOf(goal.id)
    below.value = goalEl ? goalEl.getBoundingClientRect().top >= window.innerHeight : Boolean(!goal && feed.nextCursor)

    const line = feed.firstCaughtUp === null ? null : elementOf(feed.firstCaughtUp)
    const top = line?.getBoundingClientRect().top
    // Come to with the line already above, as after a refresh further down.
    if (skipped === null) skipped = line ? top < viewTop() - 1 : false
    const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 1
    const reached = skipped
      ? window.scrollY < 1
      : line ? top < window.innerHeight : feed.lineLoaded || (!feed.nextCursor && atEnd)
    if (!reached) return
    feed.caughtUp = true
    position.see(Math.max(...feed.entries.map(activityOf).filter((ms) => ms <= Date.now())))
  }

  function savePlace () {
    clearTimeout(rest)
    rest = null
    if (!scrolled || !feed.unfiltered || feed.loading) return
    const id = window.scrollY < 1 ? feed.ids[0] : anchorOf(items(), viewTop(), idOf, 0)?.ids[0]
    const entry = feed.entries.find((one) => String(one.id) === String(id))
    if (entry) position.leaveAt(activityOf(entry))
  }

  let frame = null
  function onScroll () {
    // Arriving at the top is not reading: only a scroll down starts a place.
    if (window.scrollY >= 1) scrolled = true
    if (frame === null) {
      frame = requestAnimationFrame(() => {
        frame = null
        look()
      })
    }
    if (!scrolled) return
    clearTimeout(rest)
    rest = setTimeout(savePlace, REST_MS)
  }

  /** Reads the position; `fresh` when the list was just loaded, and so begins a visit. */
  async function begin (fresh) {
    const mine = ++run
    if (fresh) ready = false
    if (!feed.unfiltered || feed.offline || feed.error) return
    const known = await position.load()
    if (mine !== run || gone || !known || !feed.unfiltered) return
    if (fresh) feed.startVisit(position.seen)
    left.value = position.place ?? position.seen
    ready = true
    skipped = null
    await nextTick()
    look()
  }

  /** Goes to the place, loading as many pages as it takes. */
  async function resume () {
    if (resuming.value) return
    resuming.value = true
    try {
      for (let page = 0; !target() && feed.nextCursor && !feed.error && page < MAX_CONTINUE_PAGES; page++) await feed.loadMore()
      await nextTick()
      const el = elementOf((target() ?? feed.entries.at(-1))?.id)
      if (!el || gone) return
      skipped = true
      window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - viewTop() - 12, left: 0 })
    } finally {
      resuming.value = false
    }
    look()
  }

  const onVisibility = () => (document.visibilityState === 'hidden' ? rest && savePlace() : look())

  watch(() => feed.loading, (loading) => { if (!loading) begin(true) })
  watch([() => feed.ids.length, () => feed.ids[0], () => feed.firstCaughtUp, restoring], () => look(), { flush: 'post' })
  onMounted(() => {
    // Back on a list that was kept: its line stays as it was.
    if (!feed.loading && feed.ids.length) begin(!feed.visited)
    window.addEventListener('scroll', onScroll, { passive: true })
    document.addEventListener('visibilitychange', onVisibility)
  })
  onBeforeUnmount(() => {
    gone = true
    if (rest) savePlace()
    if (frame !== null) cancelAnimationFrame(frame)
    window.removeEventListener('scroll', onScroll)
    document.removeEventListener('visibilitychange', onVisibility)
  })

  return { offered, resuming, resume }
}
