# Admin Models page

## Why

Iris runs on whatever models the node administrator chooses, for everyone on the node. A non-admin's chat uses the administrator's settings, and their grants (`use_paid_models`, `use_subscription_models`, `use_local_models`) only decide whether that mode is open to them. Today the choice is made in Rhizome's own settings page. Jot's first release should let the administrator make it from Jot.

## Goals

- Choose the mode: paid API, ChatGPT subscription, or local models.
- Choose the chat model and the helper model from what that mode offers.
- Connect and disconnect a ChatGPT subscription.
- Before saving, see who would lose Iris under the chosen mode, with a link to People.

## Non-goals

- Setting API keys. Rhizome reads them from its environment (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`) and offers no API to see or change them, so the page says where they go.
- Per-person model choice. Rhizome has none.

## Approaches

1. **A new Models admin page (chosen),** between Iris and Usage. Model choice is its own concern, and the page needs room for the subscription sign-in.
2. **A card on the Iris page.** That page already holds the goal, protocol and model warmth; adding modes and sign-in would crowd it.

## Design

Rhizome's `/api/inference` API, for administrators:

- `GET /settings`: `{ revision, mode, profiles, selected_profile, providers, browser_signin_available }`. `mode` is `legacy` until first saved. The saved models are in `profiles[selected_profile]`.
- `GET /models?mode=&provider=&connection=`: `{ models: [{ id, name, tools }] }`.
- `PUT /settings`: `{ mode, model, helper_model, provider?, connection?, revision }`; 409 when the revision is stale.
- `POST /connect` `{ provider, method, connection? }`; `POST /disconnect` `{ provider, connection }`.

The page:

- **Mode,** as three radio choices with a line each. Unset (`legacy`) shows no choice.
- **Subscription:** the ChatGPT connections with their state, a Connect button, and Disconnect for each. Connect uses the device code, which works from any browser; browser sign-in only works on the node's own machine. While a sign-in waits, the page reads the settings every few seconds and shows the code and OpenAI's link.
- **Models:** chat model and helper model selects. A model that can't use tools is disabled for chat, since Iris needs them.
- **Who loses Iris:** active non-admin accounts without the chosen mode's grant, named, with a link to People.
- **Save,** with the revision. A 409 reloads and says the settings changed elsewhere.
- A node without the API shows that it offers no model settings.

## Left to the builder

Wording, layout, the polling interval, and test structure.
