import { useSessionStore } from 'src/stores/session.js'

// Self-Health names each account's own writer `nurse [<code>]`; a history from before accounts has plain `nurse`.
const NURSE = /^nurse( \[|$)/

/** Whether a thought is the person's own, or their Nurse's from what they said. */
export const isOwn = (e) => e.speaker_id === useSessionStore().speakerId || (NURSE.test(e.username) && e.tier === 'private')

/**
 * What to ask Rhizome's list for to find them all, as `isOwn` then tells: the
 * Nurse's have another writer, and are among the private thoughts the person can see.
 */
export const ownQueries = () => [{ speaker_id: useSessionStore().speakerId }, { tier: 'private' }].map((whose) => ({ domain: 'health', ...whose }))
