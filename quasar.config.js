/* eslint-env node */
import { configure } from 'quasar/wrappers'
import { config as configDotenv } from 'dotenv'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import VueI18nPlugin from '@intlify/unplugin-vue-i18n/vite'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))

let envParsed = {}
try {
  envParsed = configDotenv().parsed || {}
} catch {}

/**
 * Forwards a path to the Rhizome node. On writes Rhizome requires `Origin`
 * to equal the origin built from the `Host` it receives: `changeOrigin`
 * rewrites `Host` to the target and `proxyReq` sets `Origin` to match.
 * Rhizome also rejects `Sec-Fetch-Site: cross-site` and `same-site`; through
 * this proxy the browser sends `same-origin`, which passes.
 * An invalid `target` throws when the config loads. `prefix` is removed from
 * the path, for another Rhizome app served beside the node.
 */
function rhizomeProxy (target, { ws = false, prefix = '' } = {}) {
  const origin = new URL(target).origin
  return {
    target,
    changeOrigin: true,
    ws,
    ...(prefix && { rewrite: (path) => path.slice(prefix.length) || '/' }),
    configure: (proxy) => {
      proxy.on('proxyReq', (req) => req.setHeader('origin', origin))
      // A websocket upgrade is a different request event, with the same check.
      proxy.on('proxyReqWs', (req) => req.setHeader('origin', origin))
    }
  }
}

export default configure(function (ctx) {
  const rhizomeUrl = process.env.RHIZOME_URL || envParsed.RHIZOME_URL || 'http://127.0.0.1:4444'

  const selfHealthUrl = process.env.SELF_HEALTH_URL || envParsed.SELF_HEALTH_URL

  return {
    boot: ['i18n'],

    css: ['app.scss'],

    extras: ['roboto-font'],

    build: {
      target: {
        browser: ['es2022', 'firefox115', 'chrome115', 'safari16'],
        node: 'node20'
      },
      vueRouterMode: ctx.modeName === 'bex' ? 'hash' : 'history',
      // APP_VERSION feeds Settings' version and the What's new dialog, which
      // also lists changelog/unreleased/ on the dev server, or in a build
      // made with SHOW_UNRELEASED=1.
      env: { ...envParsed, APP_VERSION: pkg.version, SHOW_UNRELEASED: ctx.dev || Boolean(process.env.SHOW_UNRELEASED) },

      // deploy/update.mjs reads which version is being served. Written after
      // the service worker's file list, so it is not precached.
      afterBuild ({ quasarConf }) {
        if (ctx.modeName === 'pwa') writeFileSync(resolve(quasarConf.build.distDir, 'version.json'), JSON.stringify({ version: pkg.version }) + '\n')
      },

      vitePlugins: [
        [
          VueI18nPlugin,
          {
            // Locale directories only: the plugin compiles every matched file
            // as a message resource, which would empty `src/i18n/index.js`.
            include: [resolve(__dirname, './src/i18n/*/**'), resolve(__dirname, './src/modules/*/i18n/*/**')],
            compositionOnly: false,
            fullInstall: true
          }
        ]
      ]
    },

    devServer: {
      server: { type: 'http' },
      port: 8080,
      open: true,
      proxy: {
        '/api': rhizomeProxy(rhizomeUrl),
        '/ws': rhizomeProxy(rhizomeUrl, { ws: true }),
        ...(selfHealthUrl && { '/apps/self-health': rhizomeProxy(selfHealthUrl, { ws: true, prefix: '/apps/self-health' }) }),
        '/.well-known/rhizome': rhizomeProxy(rhizomeUrl)
      }
    },

    framework: {
      // Quasar's own icons (a select's arrow, a dialog's close) as SVG, like
      // the app's in src/icons.js, so no icon font is loaded.
      iconSet: 'svg-mdi-v7',
      config: {},
      plugins: []
    },

    animations: [],

    // The manifest is src-pwa/manifest.json; the service worker is
    // src-pwa/custom-service-worker.js.
    pwa: {
      workboxMode: 'InjectManifest',
      injectPwaMetaTags: true,
      swFilename: 'sw.js',
      manifestFilename: 'manifest.json',
      useCredentialsForManifestTag: false
    },

    bex: {
      extendBexManifestJson (manifest) {
        manifest.manifest_version = 3
        return manifest
      }
    }
  }
})
