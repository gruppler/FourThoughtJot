import { onBeforeUnmount, watch } from 'vue'
import { setCssVar, useQuasar } from 'quasar'
import { useComposerStore } from 'src/stores/composer.js'
import { onColor, primaryHex, primaryInk } from 'src/utils/type-color.js'

/**
 * Makes the app's primary colour the composer draft's type colour, live, on
 * `<body>`: `--q-primary` (every `bg-primary`, `text-primary` and
 * `color="primary"`), `--jot-on-primary` (text on it) and
 * `--jot-primary-ink` (the primary colour as text or an icon on the page,
 * which depends on the theme) and `--jot-inverse-ink` (the same on an inverted
 * surface, such as the undo toast: the other theme's ink). An unknown type counts
 * as statement.
 *
 * Install once, from the root component; it stops on unmount.
 */
export function useTypeTheme () {
  const $q = useQuasar()
  const composer = useComposerStore()
  // Inline on <body>, so it outranks app.scss's static `.body--dark` default.
  const root = document.body

  const stop = watch(
    () => [composer.draft.type, $q.dark.isActive],
    ([type, dark]) => {
      const hex = primaryHex(type)
      setCssVar('primary', hex, root)
      root.style.setProperty('--jot-on-primary', onColor(hex))
      root.style.setProperty('--jot-primary-ink', primaryInk(type, dark))
      root.style.setProperty('--jot-inverse-ink', primaryInk(type, !dark))
    },
    { immediate: true }
  )
  onBeforeUnmount(stop)
}
