import { defineAsyncComponent } from 'vue'
import ICONS from 'src/icons.js'
import { useRequester } from 'src/services/rhizome/index.js'
import { PREFIX } from './prefix.js'
import { useHealthStore } from './stores/health.js'
import enUS from './i18n/en-US/index.js'

const meta = { auth: true, module: 'health' }

/** Self-Health (https://github.com/speakerjohnash/self-health): health notes, readings, and what its agents make of them. */
export default {
  id: 'health',
  prefix: PREFIX,
  nav: {
    to: '/health',
    icon: ICONS.health,
    label: 'health.title',
    pages: [
      { to: '/health/chat', icon: ICONS.nurse, label: 'health.nurse' },
      { to: '/health/trends', icon: ICONS.trends, label: 'health.navTrends' },
      { to: '/health/reports', icon: ICONS.document, label: 'health.navReports' },
      { to: '/health/story', icon: ICONS.story, label: 'health.navStory' },
      { to: '/health/thoughts', icon: ICONS.thoughts, label: 'health.navThoughts' }
    ]
  },
  routes: [
    { path: 'health', component: () => import('./pages/HealthPage.vue'), meta },
    { path: 'health/chat', component: () => import('./pages/NursePage.vue'), meta: { ...meta, placesItself: true } },
    { path: 'health/reports', component: () => import('./pages/ReportsPage.vue'), meta },
    { path: 'health/story', component: () => import('./pages/StoryPage.vue'), meta },
    { path: 'health/thoughts', component: () => import('./pages/ThoughtsPage.vue'), meta },
    { path: 'health/trends', component: () => import('./pages/TrendsPage.vue'), meta },
    { path: 'health/trends/:tag', component: () => import('./pages/TrendPage.vue'), meta }
  ],
  models: defineAsyncComponent(() => import('./components/HealthModels.vue')),
  messages: { 'en-US': enUS },
  // Not `account-state`, which makes a health workspace for whoever asks.
  async probe (session) {
    const data = await useRequester(PREFIX).get('/api/account')
    const id = session.account?.account?.account_id
    return Boolean(id) && data?.account?.account_id === id
  },
  reset: () => useHealthStore().reset()
}
