import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HttpResponse } from 'msw'
import { rhizome } from '../msw/handlers.js'
import { NODE, server } from '../msw/server.js'
import { atNodeOrigin, resetApp } from '../helpers/app.js'
import { forgetManifests, nodeManifest, ownNodeId } from 'src/utils/node-id.js'

beforeEach(() => {
  atNodeOrigin()
  forgetManifests()
})
afterEach(() => {
  forgetManifests()
  return resetApp()
})

describe('node-id', () => {
  it("reads this node's id from its manifest once per node", async () => {
    let reads = 0
    server.use(...rhizome({
      'GET /.well-known/rhizome': () => {
        reads++
        return HttpResponse.json({ node_id: 'rhizome:home', name: 'Home' })
      }
    }))
    expect(await ownNodeId(NODE)).toBe('rhizome:home')
    expect(await ownNodeId(NODE)).toBe('rhizome:home')
    expect(reads).toBe(1)
  })

  it('gives no id when the manifest names none', async () => {
    server.use(...rhizome({ 'GET /.well-known/rhizome': () => HttpResponse.json({ name: 'Home' }) }))
    expect(await ownNodeId(NODE)).toBeNull()
  })

  it('reads the manifest again after a failed read', async () => {
    let reads = 0
    server.use(...rhizome({
      'GET /.well-known/rhizome': () => {
        reads++
        return reads === 1
          ? HttpResponse.json({ error: 'down' }, { status: 503 })
          : HttpResponse.json({ node_id: 'rhizome:home', name: 'Home' })
      }
    }))
    await expect(nodeManifest(NODE)).rejects.toBeTruthy()
    expect(await ownNodeId(NODE)).toBe('rhizome:home')
    expect(reads).toBe(2)
  })
})
