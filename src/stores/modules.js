import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { MODULES } from 'src/modules/index.js'
import { useSessionStore } from 'src/stores/session.js'

/**
 * Which of Jot's modules (`src/modules`) the node's address offers the
 * signed-in account. Each is asked for once per session; one that could not
 * be reached is asked for again by the next `load()`. `has(id)` is false
 * until it is known.
 */
export const useModulesStore = defineStore('modules', () => {
  const known = ref({})
  let asking = {}
  let epoch = 0

  function ask ({ id, probe }) {
    if (id in known.value) return known.value[id]
    const started = epoch
    asking[id] ??= probe(useSessionStore())
      .then((offered) => offered, (err) => (['notFound', 'forbidden'].includes(err?.kind) ? false : null))
      .then((offered) => {
        if (started !== epoch) return
        delete asking[id]
        if (offered !== null) known.value = { ...known.value, [id]: offered }
      })
    return asking[id]
  }

  /** Asks for every module not yet known. Never rejects. */
  const load = () => Promise.all(MODULES.map(ask))
  const has = (id) => known.value[id] === true
  /** Resolves whether module `id` is offered. */
  async function supports (id) {
    await ask(MODULES.find((m) => m.id === id))
    return has(id)
  }
  const available = computed(() => MODULES.filter((m) => has(m.id)))

  /** Takes module `id` away for this session: its server turned the account away. */
  function hide (id) {
    known.value = { ...known.value, [id]: false }
  }

  function reset () {
    epoch++
    asking = {}
    known.value = {}
    for (const module of MODULES) module.reset()
  }

  return { available, load, has, supports, hide, reset }
})
