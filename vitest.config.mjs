import { defineConfig } from 'vitest/config'
import vue from '@vitejs/plugin-vue'
import { quasar, transformAssetUrls } from '@quasar/vite-plugin'
import { fileURLToPath } from 'node:url'
import { legacyExclude } from './test/legacy-exclude.mjs'

const root = (path) => fileURLToPath(new URL(path, import.meta.url))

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
      { find: '#q-app/wrappers', replacement: '@quasar/app-vite/wrappers' },
      { find: /^vue$/, replacement: 'vue/dist/vue.runtime.esm-bundler.js' }
    ]
  },
  test: {
    environment: 'happy-dom',
    setupFiles: ['test/setup.js'],
    include: ['test/**/*.spec.js'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{js,vue}', 'src-bex/**/*.js', 'src-pwa/**/*.js', 'deploy/**/*.mjs'],
      exclude: [
        'src/boot/**',
        '**/*.d.ts',
        'src/i18n/**',
        'src/modules/*/i18n/**',
        'src-pwa/register-service-worker.js',
        '.quasar/**',
        'src-bex/www/**',
        ...legacyExclude
      ],
      thresholds: { 100: true }
    }
  }
})
