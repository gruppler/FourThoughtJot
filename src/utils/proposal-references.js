const PROPOSAL_LINK = /^proposal:/
const isLink = (ref) => PROPOSAL_LINK.test(String(ref))

/** Whether two values of a proposal's field are the same, lists by what they hold. */
export const sameValue = (a, b) => a === b || (Array.isArray(a) && Array.isArray(b) && JSON.stringify(a) === JSON.stringify(b))

/**
 * The references `kept` of a proposal's `was`, as they are in `now`, once the
 * node has rewritten links to other proposals (to the stake each became, or
 * away). Null when `now` differs in any other way: the proposal was revised.
 */
export function carryReferences (was, now, kept) {
  const wanted = new Set(kept)
  const carried = []
  let next = 0
  for (const ref of was) {
    let as = null
    if (now[next] === ref) as = now[next++]
    else if (!isLink(ref)) return null
    // Rewritten to its stake; otherwise it went, with the proposal it named.
    else if (next < now.length && !was.includes(now[next])) as = now[next++]
    if (as !== null && wanted.has(ref)) carried.push(as)
  }
  return next === now.length ? carried : null
}
