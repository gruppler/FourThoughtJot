import { setupServer } from 'msw/node'
import { NODE, rhizome } from './handlers.js'

export { NODE }

/**
 * Shared msw server, started by `test/setup.js` with the default `rhizome()`
 * handlers. `server.resetHandlers()` after each test drops `server.use(...)`
 * overrides.
 */
export const server = setupServer(...rhizome())
