// Mirrors rhizome/fourthought_core.py — keep in sync manually or via script
export const ALLOWED_DOMAINS = ['cognicism', 'health', 'art', 'finance', 'research']
export const ALLOWED_TYPES = ['statement', 'reflection', 'prediction', 'question']
export const ALLOWED_TIERS = ['private', 'local', 'global']
export const TIER_RANK = { private: 0, local: 1, global: 2 }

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
