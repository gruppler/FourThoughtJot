import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parse } from 'yaml'

const read = (path) => readFileSync(resolve(process.cwd(), path), 'utf-8')
// Comments are dropped so commented-out examples never satisfy an assertion.
const uncomment = (text) => text.split('\n').map((line) => line.replace(/(^|\s)#.*$/, '')).join('\n')

const caddy = uncomment(read('deploy/Caddyfile'))
const nginx = uncomment(read('deploy/nginx.conf'))
const compose = parse(read('deploy/docker-compose.yml'))

/** An IPv4 address as an unsigned 32-bit integer. */
const ipv4 = (address) => address.split('.').reduce((n, octet) => ((n << 8) | Number(octet)) >>> 0, 0)

/** The body of the first `<opener> {` block, matching braces. */
function block (text, opener) {
  const start = text.indexOf(opener)
  if (start < 0) return null
  let depth = 0
  for (let i = text.indexOf('{', start); i < text.length; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) return text.slice(text.indexOf('{', start) + 1, i)
  }
  return null
}

describe('Caddyfile', () => {
  it.each(['handle /api/*', 'handle /ws/*', 'handle /.well-known/rhizome'])('%s proxies to the Rhizome upstream', (opener) => {
    const body = block(caddy, opener)
    expect(body).not.toBeNull()
    expect(body).toMatch(/reverse_proxy \{\$RHIZOME_UPSTREAM:127\.0\.0\.1:4444\}/)
    expect(body).toMatch(/header_up X-Forwarded-Proto \{scheme\}/)
    expect(body).toMatch(/header_up X-Forwarded-Host \{hostport\}/)
    expect(body).not.toMatch(/try_files/)
  })

  it('preserves Host', () => {
    expect(caddy).not.toMatch(/header_up\s+Host\b/i)
  })

  // Without `trusted_proxies`, Caddy replaces X-Forwarded-For with the peer
  // address, which Rhizome's login throttle relies on.
  it('never passes a client X-Forwarded-For upstream', () => {
    expect(caddy).not.toMatch(/header_up\s+[+]?X-Forwarded-For\b/i)
    expect(caddy).not.toMatch(/trusted_proxies/)
  })

  it('serves the PWA with an SPA fallback and an uncached service worker', () => {
    const body = block(caddy, 'handle {')
    expect(body).toMatch(/root \* \{\$JOT_ROOT:\/srv\/jot\}/)
    expect(body).toMatch(/try_files \{path\} \/index\.html/)
    expect(body).toMatch(/file_server/)
    expect(body).toMatch(/@sw path \/sw\.js/)
    expect(body).toMatch(/header @sw Cache-Control no-cache/)
  })

  it('serves hashed assets with a long cache and no index.html fallback', () => {
    const body = block(caddy, 'handle /assets/*')
    expect(body).toMatch(/root \* \{\$JOT_ROOT:\/srv\/jot\}/)
    expect(body).toMatch(/header Cache-Control "public, max-age=31536000, immutable"/)
    expect(body).toMatch(/file_server/)
    expect(body).not.toMatch(/try_files/)
    expect(block(caddy, 'handle {')).not.toMatch(/immutable/)
  })
})

describe('nginx.conf', () => {
  it('defines the Rhizome upstream on 127.0.0.1:4444', () => {
    expect(block(nginx, 'upstream rhizome_upstream')).toMatch(/server 127\.0\.0\.1:4444;/)
  })

  it.each(['location /api/', 'location /ws/', 'location = /.well-known/rhizome'])('%s proxies with Host and forwarded headers', (opener) => {
    const body = block(nginx, opener)
    expect(body).not.toBeNull()
    expect(body).toMatch(/proxy_pass http:\/\/rhizome_upstream;/)
    expect(body).toMatch(/proxy_set_header Host \$http_host;/)
    expect(body).toMatch(/proxy_set_header X-Forwarded-Proto \$scheme;/)
    expect(body).toMatch(/proxy_set_header X-Forwarded-Host \$http_host;/)
    expect(body).toMatch(/proxy_set_header X-Forwarded-For \$remote_addr;/)
  })

  it('serves the PWA with an SPA fallback and an uncached service worker', () => {
    expect(block(nginx, 'location / ')).toMatch(/try_files \$uri \/index\.html;/)
    expect(block(nginx, 'location = /sw.js')).toMatch(/add_header Cache-Control "no-cache"/)
  })
})

describe('docker-compose.yml', () => {
  const { caddy: proxy, rhizome } = compose.services
  const caddyIp = Object.values(proxy.networks)[0].ipv4_address
  const env = (service) => Object.fromEntries(
    (Array.isArray(service.environment) ? service.environment.map((e) => e.split(/=(.*)/s)) : Object.entries(service.environment))
  )

  it('keeps Rhizome private: only Caddy publishes ports', () => {
    expect(rhizome).not.toHaveProperty('ports')
    expect(proxy.ports.length).toBeGreaterThan(0)
  })

  it('gives Caddy a fixed address inside the network subnet and trusts only it', () => {
    expect(caddyIp).toMatch(/^\d+\.\d+\.\d+\.\d+$/)
    const network = Object.keys(proxy.networks)[0]
    const [base, prefix] = compose.networks[network].ipam.config[0].subnet.split('/')
    const mask = Number(prefix) === 0 ? 0 : (~0 << (32 - Number(prefix))) >>> 0
    expect((ipv4(caddyIp) & mask) >>> 0).toBe((ipv4(base) & mask) >>> 0)
    expect(env(rhizome).RHIZOME_TRUSTED_PROXY_IPS).toBe(caddyIp)
  })

  it('requires RHIZOME_IMAGE and configures the node for accounts behind the proxy', () => {
    expect(rhizome.image).toMatch(/^\$\{RHIZOME_IMAGE:\?.+\}$/)
    expect(env(rhizome)).toMatchObject({
      RHIZOME_ACCOUNTS_ENABLED: 'true',
      RHIZOME_HOST: '0.0.0.0',
      RHIZOME_PORT: '4444'
    })
    expect(env(proxy).RHIZOME_UPSTREAM).toBe('rhizome:4444')
  })

  it('serves the mounted PWA build read-only', () => {
    expect(proxy.image).toBe('caddy:2')
    expect(proxy.volumes).toContain('../dist/pwa:/srv/jot:ro')
  })
})
