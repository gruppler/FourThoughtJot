import { MODULES } from 'src/modules/index.js'
import { ADMIN_PAGES } from 'src/pages/admin/pages.js'

// Each admin page's component, loaded when its page is first opened.
const ADMIN_COMPONENTS = {
  node: () => import('pages/admin/AdminNodePage.vue'),
  network: () => import('pages/admin/AdminNetworkPage.vue'),
  approvals: () => import('pages/admin/AdminApprovalsPage.vue'),
  people: () => import('pages/admin/AdminPeoplePage.vue'),
  iris: () => import('pages/admin/AdminIrisPage.vue'),
  models: () => import('pages/admin/AdminModelsPage.vue'),
  usage: () => import('pages/admin/AdminUsagePage.vue')
}

const routes = [
  {
    path: '/',
    component: () => import('layouts/AppLayout.vue'),
    children: [
      { path: '', component: () => import('pages/FeedPage.vue'), meta: { auth: true } },
      { path: 'chat', component: () => import('pages/ChatPage.vue'), meta: { auth: true, chat: true, placesItself: true } },
      { path: 't/:id', component: () => import('pages/ThreadPage.vue'), meta: { auth: true } },
      { path: 'compose', component: () => import('pages/FeedPage.vue'), meta: { auth: true } },
      { path: 'settings', component: () => import('pages/SettingsPage.vue'), meta: { auth: true } },
      {
        path: 'admin',
        component: () => import('pages/admin/AdminShell.vue'),
        meta: { auth: true, admin: true },
        children: [
          // Rhizome's push links for an administrator's notifications:
          // `/admin?notification=<id>&request=<node>` for a connection request
          // opens Network at it; without `request` it is the only other kind,
          // listeners turned away, and opens Node at its live feed card.
          {
            path: '',
            name: 'admin',
            beforeEnter: (to) => {
              if (to.query.request) return { path: '/admin/network', query: to.query }
              if (to.query.notification) return { path: '/admin/node', query: to.query, hash: '#listeners' }
              return true
            }
          },
          ...ADMIN_PAGES.map(({ name }) => ({ path: name, name: `admin-${name}`, component: ADMIN_COMPONENTS[name] }))
        ]
      },
      ...MODULES.flatMap((module) => module.routes),
      { path: 'options', component: () => import('pages/OptionsPage.vue') }
    ]
  },
  { path: '/login', component: () => import('pages/LoginPage.vue') },
  { path: '/popup', component: () => import('pages/PopupPage.vue') },
  { path: '/:catchAll(.*)*', component: () => import('pages/NotFoundPage.vue') }
]

export default routes
