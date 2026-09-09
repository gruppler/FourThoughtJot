import { boot } from 'quasar/wrappers'
import { useMainStore } from 'stores/main'

export default boot(({ app, store }) => {
  // Initialize the main store so it's available globally
  const mainStore = useMainStore()
  // Make it available on the app for components that might need it before setup()
  app.config.globalProperties.$mainStore = mainStore
})