const routes = [
  {
    path: '/',
    component: () => import('layouts/MainLayout.vue'),
    children: [
      { path: '', component: () => import('pages/FeedPage.vue'), meta: { auth: true } },
      { path: 't/:id', component: () => import('pages/ThreadPage.vue'), meta: { auth: true } },
      { path: 'compose', component: () => import('pages/ComposePage.vue'), meta: { auth: true } },
      { path: 'settings', component: () => import('pages/SettingsPage.vue'), meta: { auth: true } },
      { path: 'options', component: () => import('pages/OptionsPage.vue') }
    ]
  },
  { path: '/login', component: () => import('pages/LoginPage.vue') },
  { path: '/popup', component: () => import('pages/PopupPage.vue'), meta: { auth: true } },
  { path: '/:catchAll(.*)*', component: () => import('pages/Error404.vue') }
]

export default routes
