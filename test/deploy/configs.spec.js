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

  it('answers 404 for other apps, with an example for Self-Health that removes its prefix', () => {
    const body = block(read('deploy/Caddyfile').replace(/^(\s*)# ?/gm, '$1'), 'handle_path /apps/self-health/*')
    expect(body).toMatch(/reverse_proxy 127\.0\.0\.1:7777/)
    expect(body).toMatch(/header_up X-Forwarded-Proto \{scheme\}/)
    expect(body).toMatch(/header_up X-Forwarded-Host \{hostport\}/)
    expect(block(caddy, 'handle /apps/*')).toMatch(/respond 404/)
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

  it('answers 404 for other apps until one is added', () => {
    expect(block(nginx, 'location /apps/ ')).toMatch(/return 404;/)
  })

  it('has an example for Self-Health, which removes its prefix and relays websockets', () => {
    const example = block(read('deploy/nginx.conf').replace(/^(\s*)# ?/gm, '$1'), 'location /apps/self-health/ ')
    expect(example).toMatch(/proxy_pass http:\/\/127\.0\.0\.1:7777\/;/)
    expect(example).toMatch(/proxy_set_header Upgrade \$http_upgrade;/)
    expect(example).toMatch(/proxy_set_header Host \$http_host;/)
    expect(example).toMatch(/proxy_set_header X-Forwarded-Proto \$scheme;/)
    expect(example).toMatch(/proxy_set_header X-Forwarded-For \$remote_addr;/)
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

describe('docker-compose.tunnel.yml', () => {
  const tunnel = parse(read('deploy/docker-compose.tunnel.yml'))
  const { jot, rhizome, cloudflared } = tunnel.services
  const address = (service) => service.networks.jot.ipv4_address
  const inSubnet = (ip) => {
    const [base, prefix] = tunnel.networks.jot.ipam.config[0].subnet.split('/')
    const mask = (~0 << (32 - Number(prefix))) >>> 0
    return ((ipv4(ip) & mask) >>> 0) === ((ipv4(base) & mask) >>> 0)
  }

  it('keeps Rhizome private: only Jot publishes a port, on loopback by default', () => {
    expect(rhizome).not.toHaveProperty('ports')
    expect(cloudflared).not.toHaveProperty('ports')
    expect(jot.ports).toEqual(['${JOT_PUBLISH:-127.0.0.1:4450}:4450'])
  })

  it('forwards to Rhizome, which trusts only Jot', () => {
    expect(jot.environment.JOT_RHIZOME).toBe('http://rhizome:4444')
    expect(inSubnet(address(jot))).toBe(true)
    expect(rhizome.environment.RHIZOME_TRUSTED_PROXY_IPS).toBe(address(jot))
    expect(rhizome.image).toMatch(/^\$\{RHIZOME_IMAGE:\?.+\}$/)
    expect(rhizome.environment).toMatchObject({ RHIZOME_ACCOUNTS_ENABLED: 'true', RHIZOME_HOST: '0.0.0.0', RHIZOME_PORT: '4444' })
  })

  it('has Jot trust forwarded headers only from the optional Cloudflare connector', () => {
    expect(cloudflared.profiles).toEqual(['cloudflare'])
    expect(inSubnet(address(cloudflared))).toBe(true)
    expect(jot.environment.JOT_TRUSTED_PROXY_IPS).toBe(address(cloudflared))
  })

  it('builds Jot from the repository', () => {
    expect(jot.build).toBe('..')
  })
})

describe('Dockerfile', () => {
  const dockerfile = uncomment(read('Dockerfile'))
  const ignored = uncomment(read('.dockerignore')).split('\n').map((line) => line.trim()).filter(Boolean)

  it('builds the PWA and runs docker.mjs as an unprivileged user on every interface', () => {
    expect(dockerfile).toMatch(/RUN yarn build:pwa/)
    expect(dockerfile).toMatch(/COPY --from=build \/jot\/dist\/pwa \.\/dist\/pwa/)
    expect(dockerfile).toMatch(/JOT_HOST=0\.0\.0\.0/)
    expect(dockerfile).toMatch(/^USER node$/m)
    expect(dockerfile).toMatch(/CMD \["node", "deploy\/docker\.mjs"\]/)
  })

  it('copies every file the server runs from', () => {
    const files = [...(read('deploy/docker.mjs') + read('deploy/serve.mjs')).matchAll(/from '\.\/([\w.-]+)'/g)].map(([, name]) => name)
    expect(files).toEqual(['update.mjs', 'update.mjs'])
    for (const name of [...files, 'serve.mjs', 'docker.mjs']) expect(dockerfile).toContain(`deploy/${name}`)
  })

  it('keeps updates in a folder its user can write to, which the compose file makes a volume', () => {
    expect(dockerfile).toMatch(/apk add --no-cache git/)
    expect(dockerfile).toMatch(/chown node:node \/data/)
    expect(dockerfile).toMatch(/JOT_DATA=\/data/)
    const compose = parse(read('deploy/docker-compose.tunnel.yml'))
    expect(compose.services.jot.volumes).toEqual(['jot_data:/data'])
    expect(compose.volumes).toHaveProperty('jot_data')
  })

  it('keeps local secrets and build output out of the image', () => {
    expect(ignored).toEqual(expect.arrayContaining(['.env', 'deploy/extension.env', 'node_modules', 'dist', '.git']))
  })
})

describe('jot-node.service', () => {
  const unit = read('deploy/jot-node.service')
  const settings = Object.fromEntries([...unit.matchAll(/^Environment=(\w+)=(.*)$/gm)].map(([, name, value]) => [name, value]))

  it('runs serve.mjs from the clone, forwarding to Rhizome on this machine', () => {
    expect(unit).toMatch(/^WorkingDirectory=%h\/FourThoughtJot$/m)
    expect(unit).toMatch(/^ExecStart=\/usr\/bin\/env node deploy\/serve\.mjs$/m)
    expect(settings.JOT_RHIZOME).toBe('http://127.0.0.1:4444')
  })

  it('leaves the public address and trusted proxies to the admin, which serve.mjs reads as unset', async () => {
    expect(settings.JOT_PUBLIC_URL).toBe('')
    expect(settings.JOT_TRUSTED_PROXY_IPS).toBe('')
    const { config } = await import('../../deploy/serve.mjs')
    expect(config(settings)).toMatchObject({ host: '127.0.0.1', port: 4450, publicUrl: null, trustedProxies: [] })
  })

  it('restarts after a failure and starts with the user session', () => {
    expect(unit).toMatch(/^Restart=on-failure$/m)
    expect(unit).toMatch(/^WantedBy=default\.target$/m)
  })
})
