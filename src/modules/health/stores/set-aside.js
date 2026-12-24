import { defineStore } from 'pinia'
import { ref } from 'vue'
import { keep, kept } from '../device.js'

/**
 * The Nurse's proposals put away with "Not now". Self-Health cannot discard
 * one, so they are hidden on this device, by id; `last` can be undone.
 */
export const useSetAsideStore = defineStore('health-set-aside', () => {
  const last = ref([])
  const hidden = () => kept('hidden') ?? []

  function hide (ids) {
    keep('hidden', [...new Set([...hidden(), ...ids])])
    last.value = ids
  }
  function undo () {
    keep('hidden', hidden().filter((id) => !last.value.includes(id)))
    last.value = []
  }
  /** `entries` without the hidden ones. Forgets the ids of any no longer waiting. */
  function shown (entries) {
    const ids = hidden()
    const waiting = ids.filter((id) => entries.some((e) => e.id === id && e.status === 'pending'))
    if (waiting.length < ids.length) keep('hidden', waiting.length ? waiting : null)
    return entries.filter((e) => !waiting.includes(e.id))
  }
  function reset () { last.value = [] }

  return { last, hide, undo, shown, reset }
})
