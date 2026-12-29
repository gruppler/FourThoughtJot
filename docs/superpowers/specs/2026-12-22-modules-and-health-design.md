# Jot modules, and Health as the first

Status: approved 2026-12-22, and built. Changes the user asked for after trying it are marked with the date they were added. Lines marked **(call)** are the author's decisions, not the user's.

## Why

Self-Health is a Rhizome application with three agents (Nurse, Doctor, and Specialist), numeric trackables, and private health thoughts. Its owner wants to use it and hasn't, because its interface is confusing: "I don't know where to go or what to do, other than stake some private thoughts about my health."

Its tabs are named after agents, and nothing shows that they form a loop:

1. The person tells the Nurse how they are; it records thoughts and readings.
2. The Doctor reads those and writes a report: predictions to check in two weeks, correlations, and questions asking for readings.
3. The Specialist writes a case study, which guides the Nurse and the Doctor.

Jot will host a better interface for it, through a seam other Rhizome applications can use later.

## Goals

- One **Health** page that always makes the next useful step obvious.
- Self-explanatory and naturally engaging: the content itself invites the next action.
- A module seam: an application's pages, navigation, API, and text live in one folder.
- Reuse as much of Jot's interface as possible.
- Health appears only when the node's address also serves Self-Health for the signed-in account.

## Non-goals

- Loading third-party module code at runtime. Modules ship in Jot's build.
- Changing Self-Health or Rhizome.
- Reproducing Self-Health's chart definition editor or evidence browser.
- Self-Health without accounts. It accepts only local requests, which a proxied request is not.
- Automatic or scheduled agent runs.

## Anti-goals

- Walkthrough overlays, tours, or help text standing in for a clear interface.
- Tabs or pages that require knowing which agent does what.
- Nagging: streaks, scores, badges, guilt about gaps, or medical directives.
- A copy of the chat code.

## Approaches

- **A. One Health page that knows what's next. Chosen by the user.** Agents work behind it. Trade-off: Jot decides when there is enough to offer a step.
- **B. Everything in the Nurse chat.** Most reuse, but trends and history scroll away.
- **C. Tidier versions of the current tabs.** Dropped: people would still need to know which agent they need.

## Modules

`src/modules/index.js` lists the modules. Each has a folder, `src/modules/<id>/`, whose `index.js` exports:

| Field | Meaning |
| --- | --- |
| `id` | `health`. Route names and storage keys start with it |
| `prefix` | Where its server is, on the node's address: `/apps/self-health` |
| `nav` | `{ to, icon, label, pages }`, with the label an i18n key. `pages` are its own pages, each `{ to, icon, label }` |
| `routes` | Children of `AppLayout`, loaded lazily, with `meta: { auth: true, module: id }` |
| `models` | Optional: a component with its agents' model settings, for Admin › Models |
| `messages` | Its text, merged into Jot's |
| `probe(session)` | Resolves whether the server offers it to this account |
| `reset()` | Forgets everything held for the account |

- **Availability.** A `modules` store probes each module after sign-in and keeps the answer until the session, speaker, or node changes. `has(id)` is false until known. A definite "no" is kept; a network failure is not, and is asked again on the next page change **(call)**.
- **Navigation.** `AppLayout` inserts available modules after Ask Iris (see "Navigation" below). A route guard waits for the probe and sends an unavailable module's address to the feed.
- **Reset.** `reset-on-session.js` calls every module's `reset()`.
- **API.** `createClient` splits into a requester (transport, CSRF, and errors), which takes an optional path prefix, and Rhizome's methods. A module builds its client on the same requester, so the extension's relay works unchanged.
- **Sessions.** Both servers share the account store, the `rhizome_session` cookie, and a CSRF token derived from the session, so Jot's login and token work for both. A module's 401 makes Jot check `/api/account` again; only that answer can end the session.

## Navigation

Added 2026-12-23, for all of Jot: threads and a module's pages had no place in the navigation.

- **Sections.** Every page belongs to one entry of the navigation, its section, which stays lit on all of its pages. A thread belongs to the section it was opened from (the feed, Ask Iris, or a module), and a thread opened from that thread stays there. Back, Forward, and a reload find the same section again. A thread opened from anywhere else, such as a link, belongs to the feed.
- **Beside the page**, from 600 px wide, the navigation has two modes. **Full** has names beside the icons and, below the open section, that section's `pages` and the open thread. **Mini** has icons only, with names as tooltips. The arrow at its foot switches between them, and the choice is kept on the device. Until someone chooses, it is full from 1024 px and mini below **(call)**.
- **On a phone**, the tabs at the foot have no room for pages. The section's tab stays lit on them and on its threads, and tapping it goes to the section's first page **(call)**. Health's pages are reached from the Health page itself.
- Health's pages are the Nurse, Trends, Reports, Story, and Thoughts.
- The section of each thread is kept for the browser tab only (`sessionStorage`), as the section's address and never the thread's.

## Serving

Self-Health is served under `/apps/self-health/` on the node's address, with that prefix removed before the request reaches it. The prefix is needed because both servers use paths such as `/api/fourthought` and `/api/account`.

- `deploy/serve.mjs` gains `JOT_APPS`, such as `self-health=http://127.0.0.1:7777`, with the same forwarded headers and websocket relay as Rhizome's paths. It also sets `Host` to the public host, because Self-Health reads that and ignores `X-Forwarded-Host`. `/apps/` for an unlisted app gets a 404, never the app shell.
- Self-Health compares a write's origin with the scheme and host it believes it has. It learns HTTPS from `X-Forwarded-Proto`, and only when its gunicorn trusts the proxy (`--forwarded-allow-ips`). The development server ignores that header, so over HTTPS it must run under gunicorn, with **one worker and several threads**, because runs are tracked in that process's memory. The README says so.
- Self-Health must use the node's own SQLite ledger, which is its default. With a separate ledger (a CouchDB node, or an explicit setting), health thoughts would not appear in Jot. The README states this requirement.
- `deploy/nginx.conf`, `deploy/Caddyfile`, the README, and the `quasar.config.js` dev proxy (`SELF_HEALTH_URL`) gain the same rule. The user's own Nginx Proxy Manager needs one added location; that is the user's step.
- The service worker treats `/apps/` like `/api/`: network only, never the app shell.

**Health's probe** is `GET /api/account` under the prefix. It is available only when the answer is JSON whose account ID equals the signed-in account's. That rules out an app shell returned with status 200, a different account store, and Self-Health without accounts (which has no such path).

The probe is deliberately not `account-state`: that request creates a health workspace for whoever asks, and signing in to Jot must not do that for everyone on the node. The workspace is created when a person first opens Health. The page then reads `account-state`, and if access is refused, says so and hides the tab for the session.

## The Health page

Route `/health`. One column, in this order. It is as wide as the feed, as are threads, the trends, the reports, the story, and the thoughts (`--jot-column`, added 2026-12-23). **A section exists only when it has something to show.**

```
How are you feeling today?                    [ ➤ ]
  Slept well   Headache   Took a reading            (suggestions, first days only)

The Doctor is curious about
  Resting heart rate     [ 62 ] bpm   Save
  Why this matters ▸

Ready to check
  Fiber at 30 g → weight down about 2 lb
  Your weight went down 1.4 lb. You logged fiber on 6 days, 24 g on average.
  Did you do this?   Yes   Some of the time   No

What's next
  You've logged 3 days. See what the Doctor makes of it.   [ Ask the Doctor ]

Your trends
  weight ╲╱╲ 175 lb     mood ╱╲╱ 7

Your story so far
  "Sleep and evening caffeine appear linked…"    Read it

Lately
  (your own health thoughts, as Jot's cards)
```

### Telling the Nurse

- The field at the top sends a message to the Nurse and opens the conversation (`/health/chat`), where the answer arrives. The field's question goes with it, quoted above the message, so that "good" or "fine" isn't taken as a reply to whatever the Nurse said last. The quote says that the Health page asked, since the Nurse is given the whole message as the member's words.
- The field and the conversation's message box share one draft (added 2026-12-23), so **Open the conversation** keeps what is typed, and so does coming back. It is held in memory only, and cleared when the account changes. If sending fails, the text returns to the field without the quoted question.
- What the Nurse proposes waits for approval, as Iris's proposals do. The conversation and the Health page both show what is waiting.
- Thoughts reuse `StakeProposal`. A reading gets a sibling card: name, value, unit, and the Nurse's note, with Stake.
- **Not now** hides a proposal on this device while Undo is offered. Then Self-Health dismisses it (`dismissals`), so it is gone on every device; with one that cannot, it stays hidden here until one can **(call)**.
- Jot uses one fixed conversation ID, `jot-health-conversation`. Self-Health's storage is already separate for each account, so waiting proposals follow the person between devices. The messages are shared with Self-Health's own page, but proposals made there keep a different ID and are not shown.
- **New conversation** clears the messages, on both pages. Waiting proposals stay, because they belong to the person rather than the messages.
- Self-Health dates a reading when it is approved. A reading that has waited since an earlier day says "Will be recorded as today" on its card.
- Jot reads the review preference and never changes it. When review is off, entries are staked at once and the conversation shows them as recorded.

### The conversation with the Nurse

Added 2026-12-23: the conversation has the same buttons as Iris's, where they make sense for the Nurse.

- **References.** A message can point at thoughts, picked and sent as in Iris's chat.
- **Commands.** The Nurse has its own. It notes, looks things up, and explains; what it all means is the Doctor's work, so no command asks for that **(call, including the list)**.

| Command | What it asks for |
| --- | --- |
| `/recap` | How the last week went |
| `/compare` | This week beside the one before |
| `/gaps` | What hasn't been recorded lately |
| `/note` | To record something, or what the attached thoughts say |
| `/explain` | Something, or the attached thoughts, in plain words |
| `/visit` | Help getting ready for an appointment |
| `/clear` | A new conversation |

- **Thinking first** is offered only once Self-Health says its Nurse can (the `thinking` feature). It doesn't yet.
- Lines quoted with `> ` at the start of a message, followed by an empty line, are drawn as a quotation, in Iris's chat too. That is how the Health page's question appears.

### Readings

- The Doctor's questions come from its latest report. Each becomes a field for that trackable, with its unit. The Doctor's reasoning is behind "Why this matters".
- A question disappears once that trackable has a reading newer than the report.
- Self-Health saves numbers only through the Nurse. **Save** runs the Nurse with a plain sentence ("My heartRate is 62 bpm right now.") without opening the conversation. These runs are not added to the conversation and carry none of its history. They wait their turn: only one Nurse run, from a field or the conversation, happens at a time, so Jot can tell which run made a proposal. The person has already typed and saved the value, so Jot approves the resulting proposal itself, but only if it is exactly one new reading with the same trackable and value, or there is no new one and a matching reading from today is already waiting (the Nurse avoids repeating those). Anything else is shown for approval **(call)**.
- While the run lasts the row says "Saving…". If it fails, the value stays in the field with Retry.
- A question about something not tracked yet offers **Start tracking**, a short form (name, unit, and whether it is a measurement, rating, or amount) that creates the trackable.
- Any trackable can be logged the same way from its trend.

### Ready to check

- A Doctor prediction appears once its `evaluate_at` date arrives, newest first, at most three at a time **(call)**. One due the day it was made, or whose outcome had no reading by then, has nothing to check and is not shown.
- A prediction holds an amount of the action and a signed change in the outcome. The card states the amount as given and never turns it into "more" or "less", which the data doesn't say. It also shows what was logged for the action in that time.
- Jot compares the outcome's last reading at or before the prediction with its last reading at or before `evaluate_at`. If the later one is missing, it says so and offers a field for a reading. It never calls a prediction right or wrong: it shows what was predicted and what happened.
- It asks whether the action was about the predicted amount on those days ("Was your fiber about 30 g from Dec 8 to Dec 22?"). **Skip** puts the prediction away on this device and tells no one. The answer goes to the Nurse the same way as a reading ("Between 8 and 22 December I kept fiber at about 30 g some of the time."), without the outcome, which is already recorded, so the next report can learn from it. The Nurse's proposed reflection waits for approval.
- Which predictions were answered is kept on the device **(call)**. Self-Health has no field for it.

### What's next

At most one suggestion, the first that applies **(call, including the numbers)**:

1. **A finished case study draft** is waiting: "Your story has an update" → review it.
2. **A run is under way**: its progress, in plain words.
3. **A first report**: records on three different days and no report yet → "See what the Doctor makes of it".
4. **A first story**: a report exists, there are records on seven different days, and the active case study has no text (its `approved` flag is true even when empty) → "Tell your story so far", with a field for background.
5. **A fresh report**: records on two or more days since the last report → "Ask the Doctor again".
6. **A fresh story**: 30 days and at least two reports since the last approved version → "Update your story".

After any story run, whatever its outcome, or a dismissed draft, 4 and 6 stay away for 14 days on that device. Otherwise the section is absent. Records are counted from trackable readings and health thoughts by the person or their Nurse. The Doctor and the story can also be started at any time from their own pages.

### Trends

- One small chart for each trackable with at least two readings, most recently updated first. One reading shows as a number with its date. The first six show, then **All trackables**.
- Opening one (`/health/trends/:tag`) shows its chart with 30-day, 90-day, one-year, and all ranges, its description, its readings, and any predictions or correlations about it.
- Charts are SVG, drawn by a small Vue component without D3 **(call)**. It follows each point's own `chart` metadata: dots, trend line, bars, or steps. It never joins missing days as zero, combines readings Self-Health marks `aggregation: none`, or mixes incompatible kinds. Data comes from `/api/dashboard/trackable_history`.

### Reports and the story

- `/health/reports` shows the latest Doctor report: its summary, predictions, correlations in words ("Caffeine and stress rise together, strongly"), and questions. Earlier reports are in a menu. A report whose saving failed offers **Retry saving**.
- `/health/story` shows the approved case study. A draft shows its change log first, then the full text, with **Approve** and **Dismiss**. Dismissing asks first, because it can't be undone. Earlier versions can be read and restored.
- Updating the story takes notes and, behind "How much to change", the three revision modes.

### Lately

The person's five newest thoughts in the `health` domain, private or shared, as Jot's `ThoughtCard`. Only their own (changed 2026-12-23): other people's health thoughts stay in the feed, though their replies to and votes on the person's thoughts appear as usual.

The person's own includes what their Nurse recorded from what they said. Those thoughts have the Nurse as their writer, so they are found among the private thoughts the person can see, by the writer's name (`nurse`, or `nurse [<code>]`).

**See all** opens `/health/thoughts` (added 2026-12-26), which lists all of the same thoughts, newest first, a page at a time. The feed's own filter goes by writer, so it would leave out the Nurse's. The two listings that hold them, the person's own and the private thoughts they can see, are merged in order as they are read. The list is Rhizome's, so it works while Self-Health doesn't answer. Coming Back from a thread finds it as it was.

## The first visit

The page is the "How are you feeling today?" field, three suggestions that fill it without sending, and one line: "Tell the Nurse in your own words. It turns what you say into private records you approve." Under it, "Or track something" lists Mood, Stress, Weight, and Heart rate as fields **(call)**. Everything else appears as it becomes true.

## When agents can't run

`account-state` reports whether a model is available and why not. Records, trends, reports, and the story stay readable. In place of the Nurse's field, the page states the reason and offers what fixes it:

- **Private processing is off:** Jot's existing switch, inline, with its existing explanation. It is never turned on for the person.
- **No agent access or no model:** "Ask your node's administrator", or for an administrator, a button to choose Health's models.

**Settings** (added 2026-12-23): Self-Health's own pages can't open under `/apps/self-health`, so Jot has its settings, among Jot's own rather than on a page of Health's. **Admin › Models** switches between Iris and each module with `models`, here Health's, by the same component (`ModelSettings.vue`) over Self-Health's own `/api/inference`; `?for=health` opens Health's. The private content switch and the password are the account's, already in Jot's Settings.

## Sharing the chat

`ChatPage.vue` and the chat store are written around Iris. They split into:

- `createChatStore(id, backend)`: conversation, runs, streaming, polling, and proposals. Iris's store becomes one use of it, with its public behaviour unchanged.
- `ChatConversation.vue`: messages, progress, proposals, documents, recorder, and composer. `ChatPage` keeps only what is Iris's. The page around it provides the agent's stores, name, commands, and whether it takes references, and may provide a draft shared with another field.
- A **backend** maps the calls each server names differently. The Nurse uses `/api/nurse/{run,status,cancel,runs,history,documents,stakes}` and `/ws/nurse/<run>`, and takes `history`, `conversation_id`, and `model` inside `agent_kwargs`.

Features a server doesn't advertise in `/runs` stay hidden, as today: for the Nurse, thinking first, keeping answer versions, and thread discussion. The Doctor and the Specialist use the same run-following code without a conversation. A run in progress is found again after a reload through the run ID kept for the session.

This split lands first, as its own commit, with every existing chat test passing unchanged except for import paths.

## Text and privacy

- Agents are introduced by what they do, where they first appear. The words "trackable", "stake", "verity", and "protocol" do not appear on the Health page, except on Jot's existing cards.
- Health content is never written to device storage. Only hidden proposal IDs, answered prediction IDs, current run IDs, and the date of the last story run are.
- Health text never goes to notifications, the outbox, or addresses. A trackable's name in `/health/trends/:tag` is the one exception **(call)**.
- Every model run follows a tap. Nothing runs on page load.

## Failure

- Each section loads on its own. One that fails says so with Retry, and the others stay.
- If Self-Health stops answering during a session, the page keeps what it has and says it can't be reached.
- Offline, the page says so. Messages to the Nurse are kept as a draft in memory, not in the outbox.

## Testing

- Unit tests for the module store and guard, the requester's prefix, the probe's refusals, the "What's next" rules, the prediction comparison, the automatic approval rule, and the chart's shapes.
- `serve.mjs` tests for `/apps/`: prefix removal, forwarded headers, websockets, and unlisted apps.
- Unit tests for the navigation: which section a page or thread belongs to, including after Back and a reload, and the two modes.
- Mocked API tests for the Health pages, in the existing style.
- An end-to-end test with a throwaway Rhizome and a throwaway Self-Health sharing its account store. Model output is replaced by seeded records. It must never touch `~/.self-health` or `~/.rhizome`. It runs only where a Self-Health checkout is present (`SELF_HEALTH_DIR`, default `../self-health`) and is skipped in CI, which has no access to that repository **(call)**.
- Light, dark, and phone-sized screenshots, per `docs/ui-style-guide.md`.

## Order of work

1. Split the chat.
2. The module seam and serving.
3. The Health page: Nurse, readings, trends, and Lately.
4. Reports, Ready to check, and What's next.
5. The story.

Each step works on its own. Step 3 is the first one people see and brings the changelog entry (`minor`), which later steps extend.

## Left to the builder

File layout inside the module, component names, exact wording within the rules above, chart sizing, and how sections animate, following the style guide.
