# Jot UI style guide

The rules that make Jot feel calm and trustworthy, and why each one exists. Most came from something that looked or felt wrong in use. Where a rule is enforced or implemented in code, the file is named.

## Principles

1. **Content first.** Thoughts and conversations are what people came for. Chrome stays quiet, out of the way, and never covers content.
2. **Nothing jumps.** Layout holds its shape while things load, open and close. What changes size eases into it.
3. **Never lose someone's place or work.** Scroll position, drafts, and answers survive navigation, refreshes, and failures.
4. **Made for fingers and pointers alike.** Every control works by touch, mouse, and keyboard, each in the way that suits it.
5. **Plain words.** The interface speaks like a person, names things by what they mean to the reader, and never shows internals.

## Surfaces and colour

- **Opaque over the texture.** Nothing translucent paints over the page's background texture, because the texture is visible through it and makes content hard to read. Use `--jot-surface`, `--jot-surface-tint`, or `--jot-surface-hover`. A translucent tint is allowed only on top of an opaque card, menu, or dialog, with a `translucent-ok: on <what>` comment. `test/style/opaque-surfaces.spec.js` enforces this.
- **Redeclare derived tokens for dark mode.** A custom property's `var()` resolves where it is declared, so a token mixed from another (`--jot-surface-tint`) must be declared again under `.body--dark`.
- **Type colour is a fill; its ink is for text.** Each thought type has a colour and an ink dark enough for 4.5:1 contrast on its surface (lighter inks on dark). Text, icons, and lines use the ink (`text-primary`, `--card-ink`); fills and the header use the colour (`bg-primary`, `text-primary-solid`). `src/utils/type-color.js` and `src/css/app.scss` hold them.
- **Primary follows the chosen type.** The app's primary colour follows the type being composed, so text on primary uses `--jot-on-primary`, never a fixed white or black.
- **Keep same-coloured things apart.** When an element can be the same colour as its background (a statement's green stripe in a green chat bubble), frame it with a ring of the surface colour rather than relying on the colours to differ.
- **Readable tooltips.** Tooltips use the app style: dark, 0.875rem. Quasar's 10px default is too small.

## Layout and scrolling

- **The page scrolls, not a box inside it.** Long content scrolls with the window, so the scrollbar is at the window edge and Back can restore the position. Bars that must stay in view are `position: sticky` against `--jot-header-height` and `--jot-footer-height`, which `AppLayout` measures and keeps up to date.
- **Room for reading.** Text that is read, such as Iris's answers, takes the full column width. Only the speaker's own chat messages are bubbles (at most 88%).
- **Hold the size while loading.** Skeletons take the place and size of what they stand for (a reference strip, its caption, its scores), so nothing shifts when the real content arrives.
- **Actions stay visible, but quiet.** An item's actions (answer again, edit, delete) are always shown under it, at half strength until the item is pointed at or focused. Actions that appear only on hover disappear when the pointer moves toward them, and touch screens can't hover at all.
- **Nest stacks with `jot-stack`.** It spaces with `gap` and no negative margins, so stacks nest without shifting their contents. `q-gutter-*` uses negative margins, which shift nested content sideways.
- **Text is not selectable by default.** Taps and drags never highlight the interface. Text people may want to copy (thoughts, messages, answers) opts back in with `.jot-selectable`. Fields always allow selection.

## Touch, pointer, and keyboard

- **44px targets on touch.** Buttons a finger presses are at least 44 × 44 px (`jot-square44`, `jot-h44`). Desktop may use smaller icon buttons where a mouse is precise.
- **Decide by the kind of input.** Screen width is a poor proxy. Use `(pointer: coarse)` and `(hover: none)` to tell touch from mouse. A wide tablet is still touch, and a narrow window can still have a mouse.
- **Hover has a touch equivalent.** Whatever a pointer reveals by resting on something, a finger reveals with a long press (about 450 ms) and hides on release. A long press must not also follow the link or open the browser's context menu. Previews open above a pressed link, where the finger doesn't cover them. `src/composables/thought-peek.js` contains the pattern.
- **Hover-revealed panels let the pointer cross.** A preview shown on hover stays while the pointer moves from the link onto it, through a short grace period (`LEAVE_MS`).
- **Keep a form fully in view.** A form that opens, such as a reply or an edit, scrolls into view between the sticky bars and above a phone's keyboard, and again whenever the visible area of the page (the visual viewport) shrinks. Use `revealBy` in `src/components/InlineActions.vue`.
- **Keyboard parity.** Every clickable non-button has `role="button"`, `tabindex="0"`, and Enter and Space handlers. Esc closes or cancels what is open. A touch keyboard's Enter adds a new line, and Send sends; a hardware keyboard's Enter sends.
- **Every icon button has a name.** Icon-only buttons carry an `aria-label` and a matching tooltip. Toggles carry `aria-expanded` or `aria-pressed`.
- **Icons come from `src/icons.js`.** Use the shared names, and never write an icon string inline, so one change reaches every use.

## Motion

- **Things that appear or go away animate.** Items slide in and fold away (`growIn` and `foldAway`). Content swapped in place eases between sizes (`resizeFrom`, or `reshapeFrom` for width and height together). All of these are in `src/utils/height-transition.js`, at about 220 ms with the same easing.
- **Motion explains, it doesn't decorate.** Animate the change the user just caused: an item removed, a form opening. Not ambient effects.
- **Respect reduced motion.** The helpers skip animation when the person has turned on reduced motion, or when the browser lacks Web Animations. New animations must do the same.
- **Wait for the motion to finish.** Work that measures the result, such as scrolling a form into view, waits `SETTLE_MS` for it to settle.

## Feedback: loading, failure, and undo

- **Show progress truthfully.** A status names what is happening ("Loading qwen4…", "Working…"), never a stage that isn't true. Saying "Thinking…" while a model loads is wrong. A spinner stays only while there is real work, and stops when it's confirmed done.
- **Undo beats confirm.** When someone deletes something reversible, Jot deletes it at once and offers Undo for a while (10 s in chat). Confirmation dialogs are for what can't be undone, such as discarding a draft.
- **Every Undo offer is the same toast.** Use `UndoToast` (`src/components/UndoToast.vue`): an inverted, opaque toast above the bottom bar, with a bar that runs out with the time. Pointing at it or focusing it pauses the time. Don't build a banner or an inline row for Undo.
- **Delete removes what is shown, and what came with it.** Deleting an answer with other versions removes only the version shown, and Jot shows a neighbouring version in its place. Anything the deleted item brought with it, such as stake proposals, goes too, and Undo brings it back.
- **Failure keeps the old state.** If a new attempt fails or is stopped, what it was replacing comes back: a regenerated answer restores the previous one. An error message states what happened, with a Retry button where retrying would help.
- **Explain what's unavailable.** When a thought can't be read, Jot states why (not found, needs a login, peer unreachable) instead of leaving an empty box.
- **Work survives going offline.** Drafts and the outbox of stakes and votes persist. The app sends what's waiting on its own.
- **Only use a feature the node supports.** Gate a feature on the node's advertised features (`/api/chat/runs` `features`, capabilities). An unsupported write could fail and lose work, as saving answer versions on an old node would.

## Navigation and places

- **A place belongs to its history entry.** Scroll position is saved per history entry (`placeKey`) and restored by the thought at the top of the screen. A pixel offset would break when content above it loads or changes. Places also survive a refresh (`src/utils/places.js`), and are forgotten on sign-out.
- **Filters replace; navigation pushes.** Changing feed filters or search uses `router.replace`, so Back leaves the feed rather than stepping through filter states. Opening a thread or page pushes.
- **Opening at a thought shows that thought.** A thread opened at a thought outlines it and scrolls it into view if needed. Back and Forward keep their saved place instead. If the thought is a vote, which threads don't show, the thought it votes on is focused.
- **Late work doesn't hijack navigation.** Debounced searches and other delayed actions check they're still wanted before changing the route (see the `leaving` flag in `FeedPage`).

## Content and copy

- **Sentence case, plain verbs.** "Answer again", "Edit and send again", "Delete with its answer". Each label states what will happen.
- **Name things as the reader knows them.** Refer to a thought by its text, or by `#id` shown as a link with a preview. Never show bare internal ids, run ids, or raw errors.
- **Iris's name comes from the node.** Strings that mention the assistant take `{name}` (`irisName`), because nodes may rename her.
- **Every string goes through i18n.** Keys fall back to themselves as text, but any interpolated string ("Loading {model}…") needs an entry in `src/i18n/en-US/index.js`.
- **Use the ellipsis character.** Write "Working…", not "Working...".

## Thoughts and references

- **One look for a thought, everywhere.** A thought is a `ThoughtStrip` or `ThoughtCard` with its type stripe and colour. A reference (`ThoughtReference`) unfolds in place to show its author, type, scores, and age, and opens with its own button.
- **The parent comes before the text; references come after it.** On a thought or message, the thought it answers is displayed above its own words, and the thoughts it cites below those words, as in Rhizome. This applies to cards in the feed and threads, chat bubbles, and proposals. A thought that is both the parent and a reference is listed once, as the parent.
- **Attached thoughts are placed above where you type.** While writing, in the composer, the chat box, or a proposal being edited, the attached thoughts stay above the text field, so you can see them as you type.
- **The feed puts the newest activity first.** Where the node supports activity order, the feed orders threads by their latest reply. A card shows when its thread was last answered, highlighted in the thought's type colour when replies came in after you last opened the thread.
- **What a message refers to is visible and editable.** The thoughts attached to a message are displayed with it, and editing the message lets you remove or add them with the same picker as the composer.
- **What the model sees is not what the reader sees.** Hints ("more concisely") and thinking go to or come from the model but aren't saved as the speaker's words. Earlier answers are kept for the reader and never sent back to the model.

## Rendered text

- **Tables are readable at any width.** A table in rendered markdown sits on an opaque surface with a tinted header row, ruled rows, and padded, top-aligned cells. A table wider than its column scrolls sideways; on a phone the cells keep a minimum width rather than wrapping a word or two per line.

## Before shipping a UI change

1. Look at it: take light and dark screenshots, plus a phone-sized touch viewport whenever touch behaviour differs. Check that nothing overlaps and that the text is readable on its surface.
2. Test behaviour: a unit test for the logic and a Playwright test for real layout (scrolling, sticky bars, sizes). Check that a new test fails without the change.
3. Run the full suite with `vtest` and the affected e2e specs.
4. If you broke a rule here on purpose, change the rule here too, with the reason.
