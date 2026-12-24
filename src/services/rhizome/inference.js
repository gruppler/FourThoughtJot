/**
 * The calls of Rhizome's model settings, `/api/inference`, for administrators.
 * Every Rhizome application has them, each with choices and sign-ins of its own;
 * `requests` (`{ get, put, post }`) says whose.
 */
export const inferenceCalls = ({ get, put, post }) => ({
  // How agents run for everyone on the node:
  // `{ revision, mode, profiles, selected_profile, providers, browser_signin_available }`.
  // `mode` is 'api', 'subscription', 'local', or 'legacy' before the first save.
  inferenceSettings: () => get('/api/inference/settings'),
  // A mode's models, `{ models: [{ id, name, tools }] }`; a subscription's need its provider and connection.
  inferenceModels: (mode, { provider, connection } = {}) => get('/api/inference/models', { mode, provider, connection }),
  // Saves `{ mode, model, helper_model, provider?, connection? }` at `revision`; 409 when it is stale. Answers the settings.
  saveInferenceSettings: (settings) => put('/api/inference/settings', settings),
  // Starts a subscription sign-in: `{ connection, url, instruction, user_code? }` (a user code for method 'device').
  connectSubscription: (provider, method, connection) => post('/api/inference/connect', { provider, method, ...(connection ? { connection } : {}) }),
  disconnectSubscription: (provider, connection) => post('/api/inference/disconnect', { provider, connection })
})
