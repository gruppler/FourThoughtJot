/* eslint-env node */
import { configure } from 'quasar/wrappers'
import { config as configDotenv } from 'dotenv'
import { resolve } from 'node:path'
import VueI18nPlugin from '@intlify/unplugin-vue-i18n/vite'

let envParsed = {}
try {
  envParsed = configDotenv().parsed || {}
} catch {}

export default configure(function (ctx) {
  return {
    supportTS: false,
    boot: ['i18n', 'pinia'],

    css: ['app.scss'],

    extras: ['mdi-v7', 'roboto-font'],

    build: {
      target: {
        browser: ['es2022', 'firefox115', 'chrome115', 'safari16'],
        node: 'node20'
      },
      vueRouterMode: 'hash',
      env: envParsed,

      vitePlugins: [
        [
          VueI18nPlugin,
          {
            include: [resolve(__dirname, './src/i18n/**')],
            compositionOnly: false,
            fullInstall: true
          }
        ]
      ]
    },

    devServer: {
      server: { type: 'http' },
      port: 8080,
      open: true
    },

    framework: {
      config: {},
      plugins: ['LocalStorage', 'Notify', 'Dialog']
    },

    animations: [],

    ssr: {
      pwa: false,
      prodPort: 3000,
      middlewares: [ctx.prod ? 'compression' : '', 'render']
    },

    pwa: {
      workboxMode: 'generateSW',
      injectPwaMetaTags: true,
      swFilename: 'sw.js',
      manifestFilename: 'manifest.json',
      useCredentialsForManifestTag: false,
      manifest: {
        name: 'FourThought Jot',
        short_name: 'FourThought Jot',
        description: 'A logging tool for the FourThought protocol',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#1d1d1d',
        theme_color: '#888',
        icons: [
          { src: 'icons/icon-128x128.png', sizes: '128x128', type: 'image/png' },
          { src: 'icons/icon-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-256x256.png', sizes: '256x256', type: 'image/png' },
          { src: 'icons/icon-384x384.png', sizes: '384x384', type: 'image/png' },
          { src: 'icons/icon-512x512.png', sizes: '512x512', type: 'image/png' }
        ]
      }
    },

    cordova: {},
    capacitor: { hideSplashscreen: true },

    electron: {
      bundler: 'packager',
      packager: {},
      builder: { appId: 'fourthoughtjot' }
    },

    bex: {
      contentScripts: ['content-script'],

      extendBexManifestJson (manifest) {
        manifest.manifest_version = 3
        return manifest
      }
    }
  }
})
