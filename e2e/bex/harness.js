// Runs as an extension page in the Firefox smoke test. Drives the real
// background relay through `runtime.sendMessage` and posts what it saw to
// the collector named in `harness-config.json`, which the smoke script
// writes into the test copy.
const api = globalThis.browser

async function call (req) {
  const reply = await api.runtime.sendMessage({ type: 'rhizome', req })
  if (!reply?.ok) throw new Error(`${req.method} ${req.path}: ${JSON.stringify(reply?.error ?? reply)}`)
  return reply.res
}

async function run (config, results) {
  results.set = await api.runtime.sendMessage({ type: 'node.set', nodeUrl: config.nodeUrl })
  const status = await api.runtime.sendMessage({ type: 'node.status' })
  results.granted = status.granted
  results.rules = await api.declarativeNetRequest.getDynamicRules()

  const login = await call({
    method: 'POST',
    path: '/api/account/login',
    body: { login_name: config.login, password: config.password }
  })
  results.login = login.status
  const headers = { 'X-Rhizome-CSRF': login.data?.csrf_token }

  const stake = await call({
    method: 'POST',
    path: '/api/fourthought/stake',
    headers,
    body: { thought: config.thought, type: 'statement', domain: 'cognicism', tier: 'local', verity: 0.5, valence: 0 }
  })
  results.stake = stake.status
  results.stakeId = stake.data?.id

  const vote = await call({
    method: 'POST',
    path: '/api/fourthought/vote',
    headers,
    body: { id: stake.data?.id, verity: 0.8, valence: 0.2 }
  })
  results.vote = vote.status

  const logout = await call({ method: 'POST', path: '/api/account/logout', headers, body: {} })
  results.logout = logout.status
}

async function main () {
  const config = await (await fetch('harness-config.json')).json()
  const results = {}
  let payload
  try {
    await run(config, results)
    payload = { ok: true, results }
  } catch (err) {
    payload = { ok: false, error: err?.message ?? String(err), results }
  }
  document.getElementById('out').textContent = JSON.stringify(payload, null, 2)
  await fetch(config.collector, { method: 'POST', body: JSON.stringify(payload) })
}

main()
