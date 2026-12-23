import { defineStore } from 'pinia'
import { ref } from 'vue'
import { useRhizome } from 'src/services/rhizome/index.js'
import { useSessionStore } from 'src/stores/session.js'

// What Rhizome takes: larger files are refused before they are sent.
export const MAX_BYTES = 20 * 1024 * 1024
export const ACCEPT = '.pdf,.docx,.txt,.md,.csv,.json,.log,.srt,.vtt,text/*'

const TRANSCRIPT = /^Transcript-.+\.txt$/
/** Whether document `doc` is the transcript of a recording made in chat. */
export const isTranscript = (doc) => TRANSCRIPT.test(doc.name)

/**
 * A store, kept under `id`, for the documents the speaker gave an agent to
 * read in chat, kept by its server (`api()`, as in `createChatStore`; Rhizome
 * 0.1.8). `available` is null until known and false on a node
 * without them. `problems` lists what went wrong, or what the node warned
 * of, in the last change: `{ name, message, warning }`, `name` null where it
 * concerns no one file.
 */
export const createDocumentsStore = (id, { api }) => defineStore(id, () => {
  const available = ref(null)
  const documents = ref([])
  const adding = ref(false)
  const problems = ref([])
  let epoch = 0

  const problem = (err, name = null) => {
    if (err?.kind === 'auth') useSessionStore().expire()
    problems.value = [...problems.value, { name, message: err.message, warning: false }]
  }

  /** Reads the documents. Never rejects. */
  async function load () {
    const started = epoch
    try {
      const data = await api().chatDocuments()
      if (started !== epoch) return
      documents.value = Array.isArray(data?.documents) ? data.documents : []
      available.value = Array.isArray(data?.documents)
    } catch (err) {
      if (started !== epoch) return
      if (err?.status === 404) available.value = false
      else if (err?.kind === 'auth') useSessionStore().expire()
    }
  }

  /** Adds `files`, one at a time. Resolves the documents added. */
  async function add (files) {
    if (adding.value) return []
    const started = epoch
    adding.value = true
    problems.value = []
    const added = []
    for (const file of files) {
      try {
        if (file.size > MAX_BYTES) throw new Error('Documents can be 20 MB at most')
        const { document } = await api().addChatDocument(file)
        if (started !== epoch) return []
        added.push(document)
        // The same file again is the one already there.
        documents.value = [...documents.value.filter((d) => d.id !== document.id), document]
        problems.value = [...problems.value, ...(document.warnings ?? []).map((message) => ({ name: document.name, message, warning: true }))]
      } catch (err) {
        if (started !== epoch) return []
        problem(err, file.name)
      }
    }
    adding.value = false
    return added
  }

  async function change (act, left) {
    const started = epoch
    problems.value = []
    try {
      await act()
      if (started === epoch) documents.value = left()
    } catch (err) {
      if (started !== epoch) return
      problem(err)
      // Already removed elsewhere, perhaps: show what is there.
      await load()
    }
  }
  const remove = (id) => change(() => api().removeChatDocument(id), () => documents.value.filter((d) => d.id !== id))
  /** Removes them all, when there are any. */
  const clear = async () => {
    if (documents.value.length) await change(() => api().clearChatDocuments(), () => [])
  }

  function reset () {
    epoch++
    available.value = null
    documents.value = []
    adding.value = false
    problems.value = []
  }

  return { available, documents, adding, problems, load, add, remove, clear, reset }
})

/** The documents given to the node's own agent, Iris. */
export const useChatDocumentsStore = createDocumentsStore('chat-documents', { api: useRhizome })
