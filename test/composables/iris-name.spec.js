import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HttpResponse } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { useSessionStore } from 'src/stores/session.js'
import { DEFAULT_IRIS_NAME, forgetIrisNames, useIrisName } from 'src/composables/iris-name.js'
import { nodeManifest } from 'src/utils/node-id.js'

// Counts the manifest reads, answering each with `answer(n)`.
function manifests (answer) {
  const reads = { count: 0 }
  server.use(...rhizome({
    'GET /.well-known/rhizome': () => answer(++reads.count)
  }))
  return reads
}

beforeEach(() => {
  atNodeOrigin()
  useSessionStore().nodeUrl = NODE
})
afterEach(resetApp)

describe('useIrisName', () => {
  it('is the name the node gives its agent, once its manifest is read, trimmed', async () => {
    rhizome.state.irisName = '  Juniper '
    const name = useIrisName()
    expect(name.value).toBe(DEFAULT_IRIS_NAME)
    await expect.poll(() => name.value).toBe('Juniper')
  })

  it('stays Iris when the node names no agent, or only spaces', async () => {
    const reads = manifests((n) => HttpResponse.json(n === 1 ? { node_id: 'rhizome:home' } : { node_id: 'rhizome:home', iris_name: '   ' }))
    const name = useIrisName()
    expect(name.value).toBe('Iris')
    // The read the name waits on, shared with it.
    await nodeManifest(NODE)
    expect(name.value).toBe('Iris')
    forgetIrisNames()
    const again = useIrisName()
    expect(again.value).toBe('Iris')
    await nodeManifest(NODE)
    expect(again.value).toBe('Iris')
    expect(reads.count).toBe(2)
  })

  it('is Iris with no node to ask', () => {
    const reads = manifests(() => HttpResponse.json({}))
    useSessionStore().nodeUrl = null
    expect(useIrisName().value).toBe('Iris')
    expect(reads.count).toBe(0)
  })

  it('asks once per node, and again after a failed read', async () => {
    const reads = manifests((n) => (n === 1
      ? HttpResponse.json({ error: 'down' }, { status: 503 })
      : HttpResponse.json({ node_id: 'rhizome:home', iris_name: 'Juniper' })))
    expect(useIrisName().value).toBe('Iris')
    expect(useIrisName().value).toBe('Iris')
    await expect(nodeManifest(NODE)).rejects.toBeTruthy()
    expect(reads.count).toBe(1)
    // The failed read is forgotten, so the next reader asks again.
    const name = useIrisName()
    expect(name.value).toBe('Iris')
    await expect.poll(() => name.value).toBe('Juniper')
    expect(reads.count).toBe(2)
  })

  it('drops a name read before the names were forgotten', async () => {
    let answer
    server.use(...rhizome({
      'GET /.well-known/rhizome': () => new Promise((resolve) => { answer = resolve })
    }))
    const name = useIrisName()
    expect(name.value).toBe('Iris')
    const read = nodeManifest(NODE)
    await expect.poll(() => answer).toBeTypeOf('function')
    forgetIrisNames()
    answer(HttpResponse.json({ node_id: 'rhizome:home', iris_name: 'Stale' }))
    expect((await read).iris_name).toBe('Stale')
    expect(name.value).toBe('Iris')
  })
})
