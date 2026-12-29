import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useHealthApi } from '../api.js'
import { keep, kept } from '../device.js'

/**
 * The Nurse's proposals put away with "Not now". Each is hidden on this
 * device, by id, while that can be undone (`last`); then Self-Health dismisses
 * it (`dismissals`), so it is gone from every device. An older Self-Health
 * cannot, and it stays hidden here until one can.
 */
export const useSetAsideStore = defineStore('health-set-aside', () => {
  const last = ref([])
  // Whether Self-Health can dismiss one.
  const everywhere = ref(false)
  let epoch = 0
  let told = Promise.resolve()
  const hidden = () => kept('hidden') ?? []
  const forget = (ids) => {
    const left = hidden().filter((id) => !ids.includes(id))
    keep('hidden', left.length ? left : null)
  }

  /** Has Self-Health dismiss `ids`. One it did not stays hidden here, for the next read to try again. */
  async function dismiss (ids) {
    const started = epoch
    const { dismissProposal } = useHealthApi()
    const done = await Promise.allSettled(ids.map((id) => dismissProposal(id)))
    if (started === epoch) forget(ids.filter((_, i) => done[i].status === 'fulfilled'))
  }

  /** Puts proposal `id` away, on offer to undo; one offered before is final. */
  function hide (id) {
    settle()
    keep('hidden', [...new Set([...hidden(), id])])
    last.value = [id]
  }

  /** Brings back the last one put away. */
  function undo () {
    forget(last.value)
    last.value = []
  }

  /** Ends the offer to undo. Resolves once Self-Health knows, or could not be told. */
  function settle () {
    const ids = last.value
    last.value = []
    if (everywhere.value && ids.length) told = dismiss(ids)
    return told
  }

  /**
   * `entries` without those put away. Forgets the ids of any no longer waiting,
   * and has a Self-Health with `dismissals` dismiss those not on offer to undo.
   */
  function shown (entries, dismissals) {
    everywhere.value = Boolean(dismissals)
    const ids = hidden()
    const waiting = ids.filter((id) => entries.some((e) => e.id === id && e.status === 'pending'))
    if (waiting.length < ids.length) forget(ids.filter((id) => !waiting.includes(id)))
    const final = waiting.filter((id) => !last.value.includes(id))
    if (dismissals && final.length) told = dismiss(final)
    return entries.filter((e) => !waiting.includes(e.id))
  }

  function reset () {
    epoch++
    last.value = []
    everywhere.value = false
    told = Promise.resolve()
  }

  return { last, everywhere, hide, undo, settle, shown, reset }
})
