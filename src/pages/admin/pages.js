import ICONS from 'src/icons.js'

/**
 * The admin pages, in the order the side list and the phone list show them.
 * Each is at `/admin/<name>`, its route named `admin-<name>`.
 */
export const ADMIN_PAGES = [
  { name: 'node', label: 'Node', icon: ICONS.node },
  { name: 'network', label: 'Network', icon: ICONS.network },
  { name: 'approvals', label: 'Approvals', icon: ICONS.approvals },
  { name: 'people', label: 'People', icon: ICONS.group },
  { name: 'iris', label: 'Iris', icon: ICONS.chat },
  { name: 'models', label: 'Models', icon: ICONS.models },
  { name: 'usage', label: 'Usage', icon: ICONS.usage }
]
