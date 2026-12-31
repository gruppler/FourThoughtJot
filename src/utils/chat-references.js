import { thoughtRoute } from 'src/utils/safe-markdown.js'

/*
 * Thoughts a chat message points the agent at. They travel inside the
 * message itself, as a list after its text, so the agent reads them whether
 * or not it uses its tools, Rhizome keeps them in the conversation as
 * written, and its own chat shows them as links:
 *
 *   What do these have in common?
 *
 *   Thoughts I'm referring to:
 *   - [#12](/fourthought?thought=12) (prediction): "The river will flood."
 *   - [#7](/fourthought?thought=7&node=peer-1) (statement): "It rained all week."
 *
 * The link is the one the agent already uses for thoughts, so it can read
 * further (the thread, the votes) with its tools.
 *
 * One that stands for its whole thread (`thread`) says so before its link, and
 * the node is asked to load that thread for the answer:
 *
 *   - The whole thread of [#12](/fourthought?thought=12) (prediction): "The river will flood."
 */

export const REFERENCES_HEADING = "Thoughts I'm referring to:"

const TYPES = ['statement', 'reflection', 'prediction', 'question']
const MAX_TEXT = 500
const THREAD = 'The whole thread of '

const href = ({ id, peer_id: peerId }) =>
  `/fourthought?thought=${encodeURIComponent(id)}${peerId ? `&node=${encodeURIComponent(peerId)}` : ''}`

// The thought's text on one line, cut to a readable length, in plain quotes.
function quoted (text) {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim()
  const cut = flat.length > MAX_TEXT ? `${flat.slice(0, MAX_TEXT - 1)}…` : flat
  return `"${cut.replace(/"/g, '”')}"`
}

/** `text` with the referenced thoughts listed after it; `text` alone when there are none. */
export function withReferences (text, references = []) {
  const body = String(text ?? '').trim()
  if (!references.length) return body
  const lines = references.map((r) => {
    const type = TYPES.includes(r.type) ? ` (${r.type})` : ''
    return `- ${r.thread ? THREAD : ''}[#${r.id}](${href(r)})${type}: ${quoted(r.thought)}`
  })
  return `${body}\n\n${REFERENCES_HEADING}\n${lines.join('\n')}`
}

const LINE = /^- (The whole thread of )?\[#([^\]]+)\]\(([^)\s]+)\)(?: \((statement|reflection|prediction|question)\))?: "(.*)"$/

/**
 * A message split into its own text and the thoughts it refers to, each
 * with its node (`peer_id`, null for this one) and its Jot route.
 * `references` is empty for a message without the list, or with one that
 * does not parse, which then stays in the text.
 */
export function splitReferences (content) {
  const text = String(content ?? '')
  const at = text.lastIndexOf(`\n\n${REFERENCES_HEADING}\n`)
  if (at < 0) return { text, references: [] }
  const lines = text.slice(at + REFERENCES_HEADING.length + 3).split('\n')
  const references = []
  for (const line of lines) {
    const match = LINE.exec(line)
    const route = match && thoughtRoute(match[3])
    if (!route) return { text, references: [] }
    const peerId = new URL(match[3], 'http://rhizome.invalid').searchParams.get('node')
    references.push({ id: match[2], peer_id: peerId, type: match[4] ?? null, thought: match[5], route, ...(match[1] ? { thread: true } : {}) })
  }
  return { text: text.slice(0, at), references }
}
