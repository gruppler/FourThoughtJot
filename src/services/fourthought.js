function normalizeBase (address) {
  if (!address) return null
  let base = String(address).trim().replace(/\/+$/, '')
  if (!base) return null
  if (!/^https?:\/\//i.test(base)) base = 'http://' + base
  try {
    const u = new URL(base)
    return u.origin
  } catch {
    return null
  }
}

function buildUrl (base, path, params) {
  const url = new URL(path, base + '/')
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v))
    }
  }
  return url.toString()
}

async function fetchJson (url, opts = {}) {
  const res = await fetch(url, {
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    ...opts
  })
  const text = await res.text()
  let data = null
  try { data = text ? JSON.parse(text) : null } catch { data = { raw: text } }
  if (!res.ok) {
    const msg = (data && (data.error || data.message)) || `HTTP ${res.status}`
    const err = new Error(msg)
    err.status = res.status
    err.data = data
    throw err
  }
  return data
}

export class RhizomeClient {
  constructor (address) {
    const base = normalizeBase(address)
    if (!base) throw new Error(`Invalid Rhizome address: ${address}`)
    this.base = base
    this.sessionToken = null
    this.csrfToken = null
  }

  _authHeaders () {
    const headers = {}
    if (this.sessionToken) headers['X-Rhizome-Session'] = this.sessionToken
    if (this.csrfToken) headers['X-Rhizome-CSRF'] = this.csrfToken
    return headers
  }

  async login (loginName, password) {
    const data = await fetchJson(buildUrl(this.base, '/api/account/login'), {
      method: 'POST',
      body: JSON.stringify({ login_name: loginName, password })
    })
    if (data.authenticated) {
      this.sessionToken = data.session_token || null
      this.csrfToken = data.csrf_token || null
    }
    return data
  }

  async logout () {
    try {
      await fetchJson(buildUrl(this.base, '/api/account/logout'), {
        method: 'POST',
        headers: this._authHeaders(),
        body: '{}'
      })
    } finally {
      this.sessionToken = null
      this.csrfToken = null
    }
  }

  async probe () {
    try {
      await fetchJson(buildUrl(this.base, '/api/fourthought/range'))
      return true
    } catch {
      return false
    }
  }

  async list (query = {}) {
    return await fetchJson(buildUrl(this.base, '/api/fourthought/list', query))
  }

  async speakers () {
    return await fetchJson(buildUrl(this.base, '/api/fourthought/speakers'))
  }

  async range () {
    return await fetchJson(buildUrl(this.base, '/api/fourthought/range'))
  }

  async suggest ({ thought, model, staker_username, api_key, openai_api_key }) {
    return await fetchJson(buildUrl(this.base, '/api/fourthought/suggest'), {
      method: 'POST',
      headers: this._authHeaders(),
      body: JSON.stringify({ thought, model, staker_username, api_key, openai_api_key })
    })
  }

  async distill ({ text, thought, model, staker_username, api_key, openai_api_key }) {
    const body = text !== undefined ? { text, model, staker_username, api_key, openai_api_key } : { thought, model, staker_username, api_key, openai_api_key }
    return await fetchJson(buildUrl(this.base, '/api/fourthought/distill'), {
      method: 'POST',
      headers: this._authHeaders(),
      body: JSON.stringify(body)
    })
  }

  async stake (fields) {
    return await fetchJson(buildUrl(this.base, '/api/fourthought/stake'), {
      method: 'POST',
      headers: this._authHeaders(),
      body: JSON.stringify(fields)
    })
  }

  async thread (id) {
    return await fetchJson(buildUrl(this.base, '/api/fourthought/thread', { id }))
  }

  async vote (id, verity, valence) {
    return await fetchJson(buildUrl(this.base, '/api/fourthought/vote'), {
      method: 'POST',
      headers: this._authHeaders(),
      body: JSON.stringify({ id, verity, valence })
    })
  }
}

const clientCache = new Map()

export function getRhizomeClient (address) {
  const base = normalizeBase(address)
  if (!base) throw new Error(`Invalid Rhizome address: ${address}`)
  if (!clientCache.has(base)) clientCache.set(base, new RhizomeClient(base))
  return clientCache.get(base)
}

export function clearRhizomeClientCache () {
  clientCache.clear()
}

export { normalizeBase }
