import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { quasar, transformAssetUrls } from '@quasar/vite-plugin'
import { fileURLToPath } from 'node:url'

const root = (path) => fileURLToPath(new URL(path, import.meta.url))

/**
 * Files that predate the Rhizome client rewrite and are not held to the
 * coverage gate. A task that replaces or tests one of these removes it from
 * this list; the list must be empty once the legacy code is gone.
 */
export const legacyExclude = [
  'src/stores/main.js',
  'src/services/fourthought.js',
  'src/pages/Popup.vue',
  'src/pages/Options.vue',
  'src/pages/Error404.vue',
  'src/layouts/MainLayout.vue',
  'src/App.vue',
  'src/router/**',
  'src/constants/fourthought.js',
  'src/icons.js',
  'src/stores/index.js',
  'src-bex/background.js',
  'src-bex/content-script.js',
  'src-bex/js/**'
]

export default defineConfig({
  plugins: [
    vue({ template: { transformAssetUrls } }),
    quasar({ sassVariables: 'src/css/quasar.variables.scss' })
  ],
  resolve: {
    alias: [
      { find: 'src', replacement: root('./src') },
      { find: 'app', replacement: root('./') },
      { find: 'components', replacement: root('./src/components') },
      { find: 'layouts', replacement: root('./src/layouts') },
      { find: 'pages', replacement: root('./src/pages') },
      { find: 'assets', replacement: root('./src/assets') },
      { find: 'boot', replacement: root('./src/boot') },
      { find: 'stores', replacement: root('./src/stores') },
      { find: /^vue$/, replacement: 'vue/dist/vue.runtime.esm-bundler.js' }
    ]
  },
  test: {
    environment: 'happy-dom',
    setupFiles: ['test/setup.js'],
    include: ['test/**/*.spec.js'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{js,vue}', 'src-bex/**/*.js'],
      exclude: [
        'src/boot/**',
        '**/*.d.ts',
        'src/i18n/**',
        'src-pwa/register-service-worker.js',
        '.quasar/**',
        'src-bex/www/**',
        ...legacyExclude
      ],
      thresholds: { 100: true }
    }
  }
})
