import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { HttpResponse, http } from 'msw'
import { NODE, server } from '../msw/server.js'
import { rhizome } from '../msw/handlers.js'
import { atNodeOrigin, memoryRouter, resetApp } from '../helpers/app.js'
import createAppRouter, { authGuard } from 'src/router/index.js'
import { MODULES } from 'src/modules/index.js'
import routes from 'src/router/routes.js'
import { leavingSession, watchSessionExpiry } from 'src/router/session-redirect.js'
import { useSessionStore } from 'src/stores/session.js'

beforeEach(() => atNodeOrigin())
afterEach(resetApp)

const Stub = { render: () => null }
const testRoutes = [
  { path: '/', component: Stub, meta: { auth: true } },
  { path: '/t/:id', component: Stub, meta: { auth: true } },
  { path: '/login', component: Stub },
  { path: '/options', component: Stub },
  { path: '/chat', component: Stub, meta: { auth: true, chat: true } },
  { path: '/admin', component: Stub, meta: { auth: true, admin: true } },
  { path: '/health', component: Stub, meta: { auth: true, module: 'health' } }
]

async function routerWithGuard () {
  const router = memoryRouter(testRoutes)
  router.beforeEach(authGuard)
  return router
}

describe('authGuard', () => {
  it('sends an anonymous visitor to login with the full path as next', async () => {
    const router = await routerWithGuard()
    await router.push('/t/5?peer=x')
    expect(router.currentRoute.value.path).toBe('/login')
    expect(router.currentRoute.value.query).toEqual({ next: '/t/5?peer=x' })
    // vue-router leaves `/` and `?` unescaped in query values (RFC 3986 allows both).
    const url = new URL(router.currentRoute.value.fullPath, 'http://app.test')
    expect(url.searchParams.get('next')).toBe('/t/5?peer=x')
    expect(router.resolve('/login?next=%2Ft%2F5%3Fpeer%3Dx').query).toEqual({ next: '/t/5?peer=x' })
  })

  it('sends an account without the agent from the chat to the feed', async () => {
    rhizome.signIn('reader')
    const router = await routerWithGuard()
    await router.push('/chat')
    expect(router.currentRoute.value.path).toBe('/')
  })

  it("opens another app's pages only where the node's address offers it", async () => {
    rhizome.signIn('alice')
    const router = await routerWithGuard()
    await router.push('/health')
    expect(router.currentRoute.value.path).toBe('/')
  })

  it("opens another app's pages where it does", async () => {
    rhizome.signIn('alice')
    server.use(http.get(`${NODE}/apps/self-health/api/account`, () => HttpResponse.json({ account: { account_id: 'acct-alice' } })))
    const router = await routerWithGuard()
    await router.push('/health')
    expect(router.currentRoute.value.path).toBe('/health')
  })

  it('lets only administrators into the node administration', async () => {
    rhizome.signIn('alice')
    const router = await routerWithGuard()
    await router.push('/admin')
    expect(router.currentRoute.value.path).toBe('/')
  })

  it('lets an administrator into the node administration', async () => {
    rhizome.signIn('ada')
    const router = await routerWithGuard()
    await router.push('/admin')
    expect(router.currentRoute.value.path).toBe('/admin')
  })

  it('lets an account with the agent into the chat', async () => {
    rhizome.signIn('alice')
    const router = await routerWithGuard()
    await router.push('/chat')
    expect(router.currentRoute.value.path).toBe('/chat')
  })

  it('lets an authenticated user through', async () => {
    rhizome.signIn('alice')
    const router = await routerWithGuard()
    await router.push('/t/5?peer=x')
    expect(router.currentRoute.value.fullPath).toBe('/t/5?peer=x')
  })

  it('lets anyone reach routes without meta.auth', async () => {
    const router = await routerWithGuard()
    await router.push('/options')
    expect(router.currentRoute.value.path).toBe('/options')
  })

  it('waits for init and returns true or a redirect', async () => {
    const session = useSessionStore()
    const allowed = await authGuard({ meta: {}, fullPath: '/options' })
    expect(allowed).toBe(true)
    expect(session.status).toBe('anonymous')
    expect(await authGuard({ meta: { auth: true }, fullPath: '/' })).toEqual({ path: '/login', query: { next: '/' } })
  })
})

describe('routes', () => {
  const find = (path) => routes.find((r) => r.path === path)
  const child = (path) => find('/').children.find((r) => r.path === path)

  it('nests the app pages in the main layout', () => {
    expect(find('/').children.map((r) => [r.path, Boolean(r.meta?.auth)])).toEqual([
      ['', true],
      ['chat', true],
      ['t/:id', true],
      ['compose', true],
      ['settings', true],
      ['admin', true],
      // Every page of a module needs a session.
      ...MODULES.flatMap((module) => module.routes.map((r) => [r.path, true])),
      ['options', false]
    ])
  })

  it('keeps login and popup outside the layout, and the catch-all last', () => {
    expect(find('/login').meta).toBeUndefined()
    expect(find('/popup').meta).toBeUndefined()
    expect(routes.at(-1).path).toBe('/:catchAll(.*)*')
  })

  it('loads every page lazily', async () => {
    const loaders = [
      find('/').component, find('/login').component, find('/popup').component, routes.at(-1).component,
      ...['', 't/:id', 'compose', 'settings', 'options'].map((p) => child(p).component)
    ]
    const modules = await Promise.all(loaders.map((load) => load()))
    expect(modules.map((m) => m.default.name)).toEqual([
      'AppLayout', 'LoginPage', 'PopupPage', 'NotFoundPage',
      'FeedPage', 'ThreadPage', 'FeedPage', 'SettingsPage', 'OptionsPage'
    ])
  })

  it('loads the chat and every admin page lazily, each under its own name', async () => {
    const admin = child('admin').children.filter((r) => r.component)
    const modules = await Promise.all([child('chat'), ...admin].map((r) => r.component()))
    expect(modules.map((m) => m.default.name ?? m.default.__name)).toEqual([
      'ChatPage', ...admin.map((r) => `Admin${r.path[0].toUpperCase()}${r.path.slice(1)}Page`)
    ])
    expect(admin.map((r) => r.name)).toEqual(admin.map((r) => `admin-${r.path}`))
  })
})

describe('app router', () => {
  it('uses history mode outside bex', () => {
    vi.stubEnv('MODE', 'spa')
    const router = createAppRouter()
    expect(router.options.history.base).toBe('')
    expect(router.options.scrollBehavior({ path: '/t/1', query: {} }, { path: '/', query: {} })).toEqual({ left: 0, top: 0 })
  })

  it('uses hash history in bex', () => {
    vi.stubEnv('MODE', 'bex')
    const router = createAppRouter()
    expect(router.options.history.base).toBe('/#')
  })

  it('guards navigation', async () => {
    vi.stubEnv('MODE', 'spa')
    const router = createAppRouter()
    await router.push('/compose')
    expect(router.currentRoute.value.path).toBe('/login')
    expect(router.currentRoute.value.query).toEqual({ next: '/compose' })
  })
})

describe('watchSessionExpiry', () => {
  async function signedInAt (path) {
    rhizome.signIn('alice')
    const router = await routerWithGuard()
    await router.push(path)
    const session = useSessionStore()
    const stop = watchSessionExpiry(router, session)
    return { router, session, stop }
  }

  it('sends an expired session on an auth route to login, keeping the route', async () => {
    const { router, session } = await signedInAt('/t/7?peer=p')
    session.expire()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/login'))
    expect(router.currentRoute.value.query).toEqual({ next: '/t/7?peer=p' })
  })

  it('stays on a public route', async () => {
    const { router, session } = await signedInAt('/options')
    session.expire()
    await nextTick()
    await nextTick()
    expect(router.currentRoute.value.path).toBe('/options')
  })

  it('ignores the first anonymous status from init', async () => {
    const router = await routerWithGuard()
    const session = useSessionStore()
    const replace = vi.spyOn(router, 'replace')
    watchSessionExpiry(router, session)
    await session.init()
    await nextTick()
    expect(replace).not.toHaveBeenCalled()
  })

  it('leaves a session ended inside leavingSession to its caller', async () => {
    const { router, session } = await signedInAt('/t/7')
    const replace = vi.spyOn(router, 'replace')
    await expect(leavingSession(async () => {
      session.expire()
      await nextTick()
      await nextTick()
      return 'done'
    })).resolves.toBe('done')
    expect(replace).not.toHaveBeenCalled()
    expect(router.currentRoute.value.path).toBe('/t/7')
  })

  it('redirects again once leavingSession has settled, even after a failure', async () => {
    const { router, session } = await signedInAt('/t/7')
    await expect(leavingSession(() => { throw new Error('boom') })).rejects.toThrow('boom')
    session.expire()
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe('/login'))
  })

  it('stops watching when asked', async () => {
    const { router, session, stop } = await signedInAt('/')
    stop()
    session.expire()
    await nextTick()
    await nextTick()
    expect(router.currentRoute.value.path).toBe('/')
  })
})
