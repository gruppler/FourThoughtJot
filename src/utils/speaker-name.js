// Rhizome ends the name of an app's author with part of its account's hash,
// such as "nurse [9b3b6ee6b545]", so two accounts' authors differ.
const ACCOUNT_SUFFIX = / \[[0-9a-f]{12}\]$/

/** A speaker's name as people read it: without the account code Rhizome adds to an app's author. */
export const speakerName = (name) => String(name ?? '').replace(ACCOUNT_SUFFIX, '')

/**
 * The names to list `speakers` (`[{ name, node }]`) by, in order: each
 * simple, or whole when another speaker on its node has the same simple name.
 */
export function distinctNames (speakers) {
  const key = ({ name, node }) => `${node}\n${speakerName(name)}`
  const whole = new Map()
  for (const speaker of speakers) whole.set(key(speaker), (whole.get(key(speaker)) ?? new Set()).add(speaker.name))
  return speakers.map((speaker) => (whole.get(key(speaker)).size > 1 ? speaker.name : speakerName(speaker.name)))
}
