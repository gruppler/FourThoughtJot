# Admin pages

## Why

Jot's Admin page covers only part of what a Rhizome node's administrator can do. Everything else still means opening Rhizome's own page, where the settings are spread across the Protocol, Network, and Settings tabs and a chat sidebar, in no clear order. This design brings the missing node-admin features into Jot and groups them by the job at hand.

## Goals

- An administrator can do every node-admin job in Jot that Rhizome's page offers on a node with logins.
- Each job has one obvious place, and every page has its own address, so links, notifications, and Back all work.
- It works on a phone as well as on a desktop.

## Non-goals

- **Personal settings.** Model choice, appearance, privacy, and notifications are per account in Rhizome and stay on Jot's Settings page. A follow-up adds model choice there; it is not part of this work.
- **Settings Rhizome ignores when logins are on.** API keys typed in the browser and custom chat prompts are dropped by Rhizome for accounts, so Jot doesn't offer them. Keys come from the server's environment.
- **Changing Rhizome.** Every page uses endpoints Rhizome already has. If a gap turns up, it is listed below, not built here.

## Anti-goals

- One long scrolling page like today's, or Rhizome's.
- A setting that looks saved but isn't. Each save reports whether it worked, as today's Admin page does.

## The pages

You chose six pages, with the approvals queue on a page of its own so that Network stays about connections.

Admin opens on **Node**. That is where a new administrator starts, and each of the other pages is one tap from it.

| Page | Holds | Rhizome endpoints |
|---|---|---|
| **Node** | Name and Iris's name. The connection address, with a choice of this computer, local network, or internet. The address used in shared links. The push notification contact. The live feed listener limit. Software updates: version, check, apply. | `GET/POST /api/rhizome/v1/settings`, `POST /api/rhizome/v1/address/probe`, `/api/admin/update/{status,check,apply}` |
| **Network** | Sharing on or off. Connect to a node by its address. Connection requests. Connected nodes, each with "Show its thoughts" (the feed with that peer as its source) and Disconnect. | `/api/rhizome/v1/settings` (sharing), `POST /api/rhizome/v1/peers`, `/api/rhizome/v1/pair/requests/…`, `GET/DELETE /api/rhizome/v1/peers` |
| **Approvals** | Everything from connected nodes that waits on the administrator's decision. Speakers from other nodes whose contributions this node could keep: approve or decline. Votes and replies from peers, held until approved. Claims that a remote speaker is one of this node's speakers, with a picker of this node's speakers. Below those, for information: exchanges approved here that wait on the other node, and references that failed to save, each with Retry. | `GET /api/fourthought/exchanges`, `GET/POST /api/admin/source-recognition`, `POST /api/admin/source-recognition/<exchange>`, `POST /api/fourthought/reference-retention/<id>/retry` |
| **People** | The speakers who may log in: create one with a starting password and what it may do; suspend or reactivate one; change what it may do (stake, local models, paid models, subscription models, agents, web search); reset its password; delete it, after a confirmation. Rhizome's admin API has no rename. | `/api/admin/speakers…` |
| **Iris** | Iris's goal and protocol text, editable, with the protocol's version. Model warmth, the status Admin shows today. | `GET/POST /api/protocol`, the model warmth endpoint already used |
| **Usage** | Model cost today and over 30 days, by day and by module, against the daily budget. The budget comes from the server and isn't edited here. | `GET /api/cost` |

Admin notifications open the page they concern: a connection request opens Network with that request highlighted, as `/admin?request=` does today. Listeners turned away open Node at the listener limit.

## Navigation

```
Desktop (wider than a phone)          Phone
┌──────────┬──────────────────────┐   ┌───────────────────────┐
│ Node    ◀ │ Node                │   │ Admin                 │
│ Network   │ ┌─────────────────┐ │   │  Node             ›   │
│ Approvals │ │ Name            │ │   │  Network   (1)    ›   │
│ People    │ └─────────────────┘ │   │  Approvals (3)    ›   │
│ Iris      │ ┌─────────────────┐ │   │  People           ›   │
│ Usage     │ │ Addresses       │ │   │  Iris             ›   │
│           │ └─────────────────┘ │   │  Usage            ›   │
└───────────┴─────────────────────┘   └───────────────────────┘
                                       tap → that page, Back returns
```

- **Addresses:** `/admin/node`, `/admin/network`, `/admin/approvals`, `/admin/people`, `/admin/iris`, `/admin/usage`. On a desktop, `/admin` redirects to `/admin/node`. On a phone, `/admin` is the list.
- **Badge:** a page with something waiting for the administrator shows a count beside its name, such as connection requests on Network.
- **Old links:** `/admin?request=…` from a notification goes to `/admin/network?request=…`.
- **Access:** every page keeps the admin-only route guard.
- **Layout:** the side list belongs to the Admin page. The app's own rail of Feed, Iris, Settings, and Admin stays as it is.

## Approaches considered

1. **Sub-pages with a side list, which becomes a list page on a phone.** You chose this one. Each page has its own address, nothing on one page is hidden by another, and on a phone it behaves like a settings app.
2. **Tabs across the top of one Admin page.** These are simpler to build, but six tabs don't fit a phone's width and would need to scroll, and a tab's address is less natural to link to.
3. **Today's single page split into sections that fold open.** This has the fewest changes, but it keeps the scrolling page the anti-goals rule out, and a notification can't open one section cleanly.

## Builder's calls

- Each page is its own component under `src/pages/admin/`, with today's `AdminPage.vue` split up among them. A composable holds the save and error handling the pages share.
- **Deleting a speaker** needs a confirmation first. Rhizome's delete releases the speaker's stakes and can't be undone, so an undo toast would promise something Rhizome can't do. (Settled by the reviewer from Rhizome's code.)
- **Badges** (my call): a page's badge counts the things waiting for the administrator to act on it. Network counts connection requests. The Approvals badge counts every item that waits for a decision there, the same items Rhizome's own badge counts. Node gets a dot when a software update is ready. One admin store reads these counts when Admin opens and again whenever an admin notification arrives, so they stay current from any admin page. The app rail's Admin entry gets no total, since the notifications bell already shows the same events.
- Each page's tests follow the style guide: unit tests for each page's logic, Playwright for the navigation and the phone list, and screenshots in light, dark, and phone sizes.

## Gaps to note for Rhizome (not built here)

- The daily budget can be read but not set from the API.
- Rhizome has no endpoint for a node-wide default model. Model choice is per account.
