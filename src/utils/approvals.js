const KINDS = [
  ['origin-trust-required', 'origin'],
  ['speaker-upgrade-required', 'upgrade'],
  ['speaker-approval-required', 'speaker']
]

/**
 * Why a held exchange waits on a speaker's identity, as Rhizome's
 * `identityPendingMessage` tells it: '' when it does not, else `origin`
 * (the node it came from is not yet trusted), `upgrade` (the speaker's
 * identity must be upgraded), `speaker` (an administrator must approve the
 * local representation), or `verify` (the identity is still being checked).
 */
export function identityPending (exchange) {
  const pending = exchange?.result?.canonical_transport
  if (exchange?.status !== 'held' || pending?.status !== 'pending') return ''
  const reasons = [pending.reason_code, ...(pending.sources ?? []).map((source) => source.reason_code)]
  return KINDS.find(([code]) => reasons.includes(code))?.[1] ?? 'verify'
}

/**
 * What waits for an administrator on the node's `/exchanges`, grouped as
 * Rhizome's Settings page groups it: source `requests`; held exchanges still
 * to `decide`; held exchanges already approved and `waiting` to go through;
 * and the `retention` of references. All empty unless the reader is an admin.
 */
export function approvalGroups (data) {
  const none = { requests: [], decide: [], waiting: [], retention: [] }
  if (!data?.admin) return none
  const held = (data.exchanges ?? []).filter((exchange) =>
    exchange.status === 'held' && (exchange.approved || exchange.action === 'claim' || identityPending(exchange)))
  return {
    requests: data.source_requests ?? [],
    decide: held.filter((exchange) => !exchange.approved),
    waiting: held.filter((exchange) => exchange.approved),
    retention: data.reference_retention ?? []
  }
}

/** How many things wait on an administrator's decision. */
export function pendingCount (data) {
  const { requests, decide } = approvalGroups(data)
  return requests.length + decide.length
}
