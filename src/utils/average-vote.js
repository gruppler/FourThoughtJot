const isScore = (value) => typeof value === 'number' && Number.isFinite(value)

/**
 * The average vote on a thought, as Rhizome computes it (`aggregate`): the
 * mean of each speaker's latest vote, leaving out the original stake and Iris.
 *
 * Returns `{ verity, valence, votes }`, or null when there are no votes.
 * `verity` is null for a question, which claims no truth, or when no vote has it.
 */
export function averageVote ({ aggregate, question = false }) {
  const votes = aggregate?.count ?? 0
  if (!votes) return null
  return {
    verity: question || !isScore(aggregate.verity) ? null : aggregate.verity,
    valence: isScore(aggregate.valence) ? aggregate.valence : null,
    votes
  }
}
