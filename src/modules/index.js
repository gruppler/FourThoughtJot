import health from './health/index.js'

/**
 * Other Rhizome applications with pages in Jot. Each is:
 *
 * - `id`: names its routes, storage keys, and text
 * - `prefix`: where the node's address serves it (`/apps/<name>`)
 * - `nav`: `{ to, icon, label, pages }`, its entry in the navigation, and those of
 *   its own `pages` (`{ to, icon, label }`), shown below it where there is room
 *   (each `label` is an i18n key)
 * - `routes`: children of `AppLayout`, with `meta: { auth: true, module: id }`
 * - `models`: optional, a component with its agents' model settings, shown to
 *   administrators on Admin's Models page
 * - `messages`: its text by locale, read as `t('<id>.<key>')`
 * - `probe(session)`: resolves whether the server offers it to this account.
 *   It must change nothing there, and rejects when it cannot tell.
 * - `reset()`: forgets everything held for the account
 */
export const MODULES = [health]
