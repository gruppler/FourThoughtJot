# Store listing: FourThought Jot

Text and answers for the Chrome Web Store and addons.mozilla.org (AMO), with
the images in this folder. Both stores list the extension publicly and serve
its updates.

## Names and addresses

- **Name:** FourThought Jot
- **Homepage:** none
- **Privacy policy:** https://gruppler.github.io/FourThoughtJot/privacy.html
  (GitHub Pages, from the repo's `gh-pages` branch: a copy of
  `public/privacy.html`, so copy it there again when it changes. On AMO, paste the policy's
  text into the listing's Privacy Policy field as well.)
- **Support:** https://github.com/gruppler/FourThoughtJot/issues (AMO's support site field; leave its support email
  empty). The Chrome dashboard still asks for a verified contact email on the
  developer account.
- **Chrome category:** Productivity → Workflow & Planning
- **Firefox categories:** Social & Communication; Search Tools
- **Language:** English

## Summary

Chrome allows 132 characters; AMO allows 250.

> Stake a thought from any page: turn what you read into a claim with your confidence and values, kept on your own Rhizome node.

## Description

> FourThought Jot puts your thoughts on the record. Select text on any page, or start from a blank note, and stake it as one of four kinds of thought:
>
> • Statement: what is true now
> • Reflection: what happened
> • Prediction: what will happen
> • Question: what remains unknown
>
> Each stake carries how sure you are (verity) and how it relates to what you value (valence), so that over time you, and the people you share with, can see which ideas proved right.
>
> Jot works with a Rhizome node: one you run yourself, or one run by someone you trust. Your thoughts go to that node and nowhere else. Choose who sees each one: just you, the people on your node, or the nodes it connects to.
>
> In the extension:
> • Right-click selected text and choose "Stake selection in Jot".
> • Add the page's link as the thought's source, if you want it.
> • Open your node's feed, its threads, and Iris, its assistant, in the side panel.
>
> Jot has no ads, analytics, or tracking. The extension requests access to your node's address alone, and reads a page only when you ask for that.
>
> Jot is built for Cognicism, a practice of collective intelligence in which people own their histories and choose what to share. You need an account on a Rhizome node to use Jot.

## Images

| File | Size | Use |
| --- | --- | --- |
| `1-stake-selection.png` | 1280×800 | Screenshot: staking selected text from an article |
| `2-feed.png` | 1280×800 | Screenshot: the node's feed |
| `3-thread.png` | 1280×800 | Screenshot: a question with its answers |
| `promo-tile-440x280.png` | 440×280 | Chrome's small promo tile |

The icon comes from the build (`src-bex/icons/icon-128x128.png`).

Captions, for AMO:

1. Select text on any page and stake it, with your confidence and values.
2. See what people on your node are thinking.
3. Follow a question and the answers people stake to it.

## Chrome: privacy practices tab

**Single purpose:**

> Write FourThought stakes (short claims with a confidence and a value judgment) to the user's own Rhizome node, including from text the user selects on a web page.

**Permission justifications:**

| Permission | Justification |
| --- | --- |
| `storage` | Keeps the user's node address, preferences, and unsent drafts on the device. |
| `contextMenus` | Adds "Stake selection in Jot" to the menu for selected text. |
| `activeTab` | Reads the current tab's address and title when the user opens the popup or chooses the menu item, so they can attach the page as a source. |
| `scripting` | Reads the text the user selected on the current tab, at the moment they open the popup, to fill in the thought. |
| `declarativeNetRequestWithHostAccess` | Sets the Origin header on the extension's own requests to the user's node, so the node accepts them. The rule matches only the node's address and only requests the extension makes. |
| `sidePanel` | Opens Jot in Chrome's side panel. |
| Host permissions (optional) | Requested at run time for the one node address the user enters, never for other sites. |

**Remote code:** No. All code ships in the package.

**Data usage.** Collected only when the user acts, and sent only to the Rhizome node the user chooses:

- **Authentication information:** the login name and password the user types to sign in to their node.
- **Website content:** text the user selects and chooses to stake.
- **Web history:** a page's address and title, only when the user chooses "Add page link".

Check all three certifications: the data is not sold to third parties, not used or transferred for purposes unrelated to the item's single purpose, and not used to determine creditworthiness or for lending.

## Firefox

- **Channel:** listed (`AMO_CHANNEL=listed`, `JOT_PUBLIC_URL` empty). The
  first version waits for Mozilla's review; AMO serves it and its updates.
- **Add-on id:** keep the build's `jot@fourthought.invalid`. An id only has to
  look like an email address, so this one names no real domain. Set
  `FIREFOX_ADDON_ID` only to change it, before the first upload; the id can
  never change afterwards.
- **Data collection:** the manifest declares `authenticationInfo`,
  `websiteContent`, and `browsingActivity` as required, the same data as
  Chrome's disclosure. Each goes only to the user's own node.
- **Notes for reviewers** (AMO asks for these with the source upload):

> The extension is a Vue 3 + Quasar app bundled with Vite. To rebuild it from the attached source with Node 22 and Yarn 1:
>
>     yarn install --frozen-lockfile
>     yarn build:firefox
>
> The output is dist/bex-firefox. The extension talks only to the Rhizome node the user enters in its options, after asking for host permission for that one origin.

## Chrome visibility

Publish as **Public** in the dashboard's Distribution tab.
