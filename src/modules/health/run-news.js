/** The message that says how `agent`'s run ended, or null: while it runs, once it was stopped, and for a story update, which waits to be reviewed. */
export function runNews (agent, run) {
  if (!run || run.busy) return null
  if (run.error) return `${agent}Failed`
  if (agent === 'doctor') return run.outcome ? 'doctorDone' : null
  return { unchanged: 'storyUnchanged', incomplete: 'storyIncomplete' }[run.outcome] ?? null
}
