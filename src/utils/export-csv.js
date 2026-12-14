/** Rhizome's export columns, in its order (`/api/fourthought/export.csv`). */
export const COLUMNS = Object.freeze([
  'id', 'timestamp', 'thought', 'type', 'domain', 'verity', 'valence',
  'tier', 'reply_to', 'references', 'speaker_id', 'username', 'interface'
])

const cell = (value) => {
  if (value === null || value === undefined) return ''
  const text = typeof value === 'string' ? value : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/**
 * One thought as Rhizome exports it. A peer's thought keeps its portable
 * stake id, and its local name stands in for a missing username.
 */
function row (entry) {
  const values = {
    ...entry,
    id: entry.remote ? entry.stake_id || entry.id : entry.id,
    username: entry.username || entry.local_username || '',
    references: JSON.stringify(entry.references ?? [])
  }
  return COLUMNS.map((column) => cell(values[column])).join(',')
}

/** The thoughts as CSV text with Rhizome's header and columns, CRLF line ends. */
export const toCsv = (entries) => [COLUMNS.join(','), ...entries.map(row)].join('\r\n') + '\r\n'

/** Saves `text` as the file `name` through a temporary download link. */
export function downloadCsv (name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }))
  const link = Object.assign(document.createElement('a'), { href: url, download: name })
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

/** A file name from the parts given, such as `fourthoughts-question-river.csv`. */
export function csvName (...parts) {
  const slug = parts
    .filter(Boolean)
    .map((part) => String(part).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''))
    .filter(Boolean)
    .join('-')
    .slice(0, 80)
  return `${slug || 'fourthoughts'}.csv`
}

/** The number of rows after the header in CSV `text`, line breaks inside quoted cells included. */
export function countRows (text) {
  let rows = 0
  let quoted = false
  let content = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '"') quoted = !quoted
    if (char === '\n' && !quoted) {
      if (content) rows++
      content = false
    } else if (char !== '\r') {
      content = true
    }
  }
  if (content) rows++
  return Math.max(0, rows - 1)
}
