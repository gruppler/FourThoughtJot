import { defineStore } from 'pinia'
import { Dark, LocalStorage } from 'quasar'
import { getRhizomeClient } from 'src/services/fourthought'
import { normalizeDomain } from 'src/constants/fourthought'

function loadServers () {
  if (!LocalStorage.has('servers')) return []
  try {
    return LocalStorage.getItem('servers')
      .map(id => LocalStorage.getItem('server-' + id))
      .filter(Boolean)
  } catch {
    return []
  }
}

function loadAuth () {
  if (!LocalStorage.has('auth')) return {}
  try { return LocalStorage.getItem('auth') || {} } catch { return {} }
}

export const useMainStore = defineStore('main', {
  state: () => ({
    dark: LocalStorage.has('dark') ? LocalStorage.getItem('dark') : 'auto',
    draft: LocalStorage.has('draft') ? LocalStorage.getItem('draft') : null,
    tier: LocalStorage.getItem('tier') || 'private',
    server: LocalStorage.getItem('server') || null,
    servers: loadServers(),
    auth: loadAuth()
  }),

  getters: {
    activeServer (state) {
      if (!state.server) return null
      return state.servers.find(s => s.id === state.server) || null
    },
    rhizomeUrl (state) {
      const s = state.servers.find(x => x.id === state.server)
      if (!s || !s.address) return null
      let base = s.address.trim().replace(/\/+$/, '')
      if (!/^https?:\/\//i.test(base)) base = 'http://' + base
      return base
    },
    isAuthenticated (state) {
      return (serverId) => !!state.auth[serverId]?.csrfToken
    }
  },

  actions: {
    setDark (mode) {
      if (mode === null) mode = 'auto'
      Dark.set(mode)
      LocalStorage.set('dark', mode)
      this.dark = mode
    },

    saveDraft (draft) {
      if (draft === null) {
        LocalStorage.remove('draft')
      } else {
        LocalStorage.set('draft', draft)
      }
      this.draft = draft
    },

    selectTier (tier) {
      LocalStorage.set('tier', tier)
      this.tier = tier
    },

    selectServer (id) {
      LocalStorage.set('server', id)
      this.server = id
    },

    async connectServer (server) {
      const client = getRhizomeClient(server.address)
      const ok = await client.probe()
      const updated = { ...server, connected: !!ok, lastChecked: new Date().toISOString() }
      LocalStorage.set('server-' + server.id, updated)
      const idx = this.servers.findIndex(s => s.id === server.id)
      if (idx >= 0) this.servers[idx] = Object.freeze(updated)
      return !!ok
    },

    disconnectServer (serverId) {
      const idx = this.servers.findIndex(s => s.id === serverId)
      if (idx < 0) return
      const server = this.servers[idx]
      const updated = { ...server, connected: false, lastChecked: null }
      LocalStorage.set('server-' + serverId, updated)
      this.servers[idx] = Object.freeze(updated)
      delete this.auth[serverId]
      LocalStorage.set('auth', this.auth)
    },

    addServer (server) {
      LocalStorage.set('server-' + server.id, server)
      this.servers.push(Object.freeze(server))
      LocalStorage.set('servers', this.servers.map(s => s.id))
    },

    updateServers (servers) {
      LocalStorage.set('servers', servers.map(s => s.id))
      this.servers = servers.map(s => Object.freeze(s))
    },

    updateServer ({ index, server }) {
      if (!this.servers[index] || server.id !== this.servers[index].id) {
        throw new Error('Server not found')
      }
      LocalStorage.set('server-' + server.id, server)
      this.servers[index] = Object.freeze(server)
    },

    removeServer (index) {
      const server = this.servers[index]
      if (!server) throw new Error('Server not found')
      LocalStorage.remove('server-' + server.id)
      delete this.auth[server.id]
      LocalStorage.set('auth', this.auth)
      this.servers.splice(index, 1)
      LocalStorage.set('servers', this.servers.map(s => s.id))
    },

    async loginServer (serverId, loginName, password) {
      const server = this.servers.find(s => s.id === serverId)
      if (!server) throw new Error('Server not found')
      const client = getRhizomeClient(server.address)
      const data = await client.login(loginName, password)
      if (data.authenticated && client.sessionToken) {
        this.auth[serverId] = { sessionToken: client.sessionToken, csrfToken: client.csrfToken }
        LocalStorage.set('auth', this.auth)
      }
      return data
    },

    async logoutServer (serverId) {
      const server = this.servers.find(s => s.id === serverId)
      if (!server) return
      const client = getRhizomeClient(server.address)
      const stored = this.auth[serverId]
      if (stored) {
        client.sessionToken = stored.sessionToken
        client.csrfToken = stored.csrfToken
      }
      await client.logout()
      delete this.auth[serverId]
      LocalStorage.set('auth', this.auth)
    },

    _restoreAuth (client, serverId) {
      const stored = this.auth[serverId]
      if (stored) {
        client.sessionToken = stored.sessionToken
        client.csrfToken = stored.csrfToken
      }
    },

    async stakeThought (thought) {
      if (this.tier === 'private') {
        console.log('[FourThoughtJot] private stake', thought)
        return { tier: 'private', ...thought }
      }
      const active = this.activeServer
      if (!active) throw new Error('No active Rhizome node selected')
      const client = getRhizomeClient(active.address)
      this._restoreAuth(client, active.id)
      const payload = {
        thought: thought.thought,
        type: thought.type,
        domain: normalizeDomain(thought.domain),
        verity: thought.verity ?? 0.5,
        valence: thought.valence ?? 0,
        tier: this.tier,
        reply_to: thought.reply_to || null,
        references: thought.references || [],
        iris_assessment_receipt: thought.iris_assessment_receipt || undefined
      }
      return await client.stake(payload)
    },

    async suggestThought (thought, opts = {}) {
      const active = this.activeServer
      if (!active || this.tier === 'private') return null
      const client = getRhizomeClient(active.address)
      this._restoreAuth(client, active.id)
      return await client.suggest({ thought, ...opts })
    },

    async distillText (text, opts = {}) {
      const active = this.activeServer
      if (!active || this.tier === 'private') return null
      const client = getRhizomeClient(active.address)
      this._restoreAuth(client, active.id)
      return await client.distill({ text, ...opts })
    }
  }
})
