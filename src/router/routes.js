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
      { path: 'admin', component: () => import('pages/AdminPage.vue'), meta: { auth: true, admin: true } },
      { path: 'options', component: () => import('pages/OptionsPage.vue') }
    ]
  },
  { path: '/login', component: () => import('pages/LoginPage.vue') },
  { path: '/popup', component: () => import('pages/PopupPage.vue') },
  { path: '/:catchAll(.*)*', component: () => import('pages/NotFoundPage.vue') }
]

export default routes
