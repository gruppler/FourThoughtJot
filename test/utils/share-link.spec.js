import { describe, expect, it } from 'vitest'
import { appOrigin, jotLink, rhizomeLink, shareTarget } from 'src/utils/share-link.js'

const LOCAL = { id: 1, tier: 'local', stake_id: 'fourthought:stake:abc:1' }
const REMOTE = { id: 'peer.test:101', tier: 'global', remote: true, peer_id: 'peer-1' }

describe('share links', () => {
  it('targets a thought by its portable id on the node that holds it', () => {
    expect(shareTarget(LOCAL, 'rhizome:home')).toEqual({ node: 'rhizome:home', thought: 'abc:1' })
    expect(shareTarget(REMOTE, 'rhizome:home')).toEqual({ node: 'peer-1', thought: 'peer.test:101' })
  })

  it('has no target for a private thought, one without a portable id, or before the node is known', () => {
    expect(shareTarget({ ...LOCAL, tier: 'private' }, 'rhizome:home')).toBeNull()
    expect(shareTarget({ id: 1, tier: 'local' }, 'rhizome:home')).toBeNull()
    expect(shareTarget(LOCAL, null)).toBeNull()
  })

  it('opens through a node app only at an address someone else can reach', () => {
    expect(appOrigin('https://rhizome.example/app/')).toBe('https://rhizome.example')
    for (const bad of ['ftp://x.example', 'https://me:pw@x.example', 'http://localhost:4444', 'http://127.0.0.1', 'http://[::1]:80', 'nonsense', '']) {
      expect(appOrigin(bad)).toBeNull()
    }
  })

  it("builds Rhizome's /fourthought link and Jot's thread link", () => {
    expect(rhizomeLink('https://r.example', { node: 'rhizome:home', thought: 'abc:1' }))
      .toBe('https://r.example/fourthought?node=rhizome%3Ahome&thought=abc%3A1')
    expect(rhizomeLink('http://localhost', { node: 'n', thought: 't' })).toBeNull()
    expect(rhizomeLink('https://r.example', null)).toBeNull()
    expect(jotLink('https://jot.example', LOCAL)).toBe('https://jot.example/t/1')
    expect(jotLink('https://jot.example', REMOTE)).toBe('https://jot.example/t/peer.test%3A101?peer=peer-1')
  })
})
