/**
 * Files that predate the Rhizome client rewrite and are not held to the
 * coverage gate. Each entry names the task that replaces or tests it; that
 * task removes the entry. Task 14 asserts the list is empty.
 */
export const legacyExclude = [
  'src/stores/main.js', // T14
  'src/services/fourthought.js', // T14
  'src/pages/Popup.vue', // T9
  'src/pages/Options.vue', // T8
  'src/pages/Error404.vue', // T14
  'src/layouts/MainLayout.vue', // T11
  'src/App.vue', // T6/T7
  'src/router/**', // T6
  'src/constants/fourthought.js', // T14
  'src/icons.js', // T14
  'src/stores/index.js', // T6
  'src-bex/background.js', // T5
  'src-bex/content-script.js', // T5
  'src-bex/js/**' // T5
]
