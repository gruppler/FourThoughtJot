// Mirrors rhizome/fourthought_core.py; Rhizome is the authority.
export const ALLOWED_DOMAINS = ['cognicism', 'health', 'art', 'finance', 'research']
export const ALLOWED_TYPES = ['statement', 'reflection', 'prediction', 'question']
export const ALLOWED_TIERS = ['private', 'local', 'global']

export function normalizeDomain (value, fallback = 'cognicism') {
  const v = String(value || fallback).trim().toLowerCase()
  if (v === 'general') return 'cognicism'
  return ALLOWED_DOMAINS.includes(v) ? v : fallback
}

export function normalizeTier (value) {
  const v = String(value || 'local').trim().toLowerCase()
  if (!ALLOWED_TIERS.includes(v)) throw new Error(`tier must be one of ${ALLOWED_TIERS.join(', ')}`)
  return v
}
