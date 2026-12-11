import { RhizomeError, classify } from './errors.js'

const MAX_DISTILL = 50000

const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value))

/**
 * Rhizome API client over a transport. Each method resolves the response
 * `data` for a status below 400 and otherwise throws `RhizomeError` with the
 * classified kind.
 *
 * Writes (any non-GET) send `X-Rhizome-CSRF` from `getCsrf()` when it is a
 * non-empty string. A write rejected with kind `csrf` awaits
 * `refreshCsrf(epoch)` once, where `epoch` is the `getEpoch()` read with the
 * token, and is retried once with the returned token; the retry's outcome is
 * final. When the refresh yields no token, the write is not resent and the
 * original `csrf` error is thrown.
 *
 * @param {{
 *   transport: (req: { method: string, path: string, query?: object, body?: any, headers?: object }) => Promise<{ status: number, data: any }>,
 *   getCsrf: () => string | null,
 *   getEpoch?: () => number,
 *   refreshCsrf: (epoch: number) => Promise<string | null>
 * }} options
 */
export function createClient ({ transport, getCsrf, getEpoch = () => 0, refreshCsrf }) {
  async function send (req, token) {
    const headers = token ? { 'X-Rhizome-CSRF': token } : {}
    const { status, data } = await transport({ ...req, headers })
    if (status < 400) return data
    throw new RhizomeError(classify(status, data), { status, data })
  }

  const get = (path, query) => send({ method: 'GET', path, query })

  async function post (path, body) {
    const req = { method: 'POST', path, body }
    // The generation is read with the token, so the retry stays with the session that started the write.
    const epoch = getEpoch()
    let rejected
    try {
      return await send(req, getCsrf())
    } catch (err) {
      if (err.kind !== 'csrf') throw err
      rejected = err
    }
    const token = await refreshCsrf(epoch)
    if (!token) throw rejected
    return send(req, token)
  }

  return {
    account: () => get('/api/account'),
    login: (login_name, password) => post('/api/account/login', { login_name, password }),
    logout: () => post('/api/account/logout', {}),

    list: (query = {}) => get('/api/fourthought/list', { ...query, include_reply_counts: 1, include_origin: 1 }),
    thread: (id, peer_id) => get('/api/fourthought/thread', { id, peer_id, include_origin: 1 }),
    reference: (id, peer_id) => get('/api/fourthought/reference', { id, peer_id }),
    votes: (id, peer_id) => get('/api/fourthought/votes', { id, peer_id }),
    speakers: () => get('/api/fourthought/speakers'),
    peers: () => get('/api/rhizome/v1/peers'),
    peerSearch: (node_id, query) => get(`/api/rhizome/v1/peers/${encodeURIComponent(node_id)}/search`, query),

    stake: (payload) => post('/api/fourthought/stake', payload),
    vote: ({ id, verity, valence, peer_id }) => post('/api/fourthought/vote', {
      id,
      verity: clamp(verity, 0, 1),
      valence: clamp(valence, -1, 1),
      ...(peer_id ? { peer_id } : {})
    }),
    suggest: ({ thought, tier, provided_type }) => post('/api/fourthought/suggest', {
      thought,
      tier,
      ...(provided_type ? { provided_type } : {})
    }),
    distill: async ({ text, tier }) => {
      if (text.length > MAX_DISTILL) {
        throw new RhizomeError('validation', { message: 'text must be 50000 characters or fewer' })
      }
      return post('/api/fourthought/distill', { text, tier })
    }
  }
}
