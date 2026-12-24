import ICONS from 'src/icons.js'

/*
 * The chat's slash commands. Rhizome's agent publishes no commands of its
 * own: it chooses among its tools (reading the ledger with SQL, proposing
 * stakes, reading and revising its protocol, searching the web where the node
 * has a key). Most commands here are prompts written to use those tools,
 * filled into the box for the speaker to edit before sending; `integrate`
 * and `clear` act at once.
 *
 * `prompt` keys name i18n messages, with a variant for when thoughts are
 * attached (`…Attached`) and one for when none are. `requires` is
 * `'references'` (some thought attached) or `'stake'` (stake access). `help`
 * names its description, `cmd<Name>Help` unless given.
 */
export const CHAT_COMMANDS = Object.freeze([
  { name: 'synthesize', icon: ICONS.cmd_synthesize, prompt: 'cmdSynthesize' },
  { name: 'challenge', icon: ICONS.cmd_challenge, prompt: 'cmdChallenge' },
  { name: 'connect', icon: ICONS.cmd_connect, prompt: 'cmdConnect' },
  { name: 'predict', icon: ICONS.cmd_predict, prompt: 'cmdPredict' },
  { name: 'stake', icon: ICONS.cmd_stake, prompt: 'cmdStake', requires: 'stake' },
  { name: 'protocol', icon: ICONS.cmd_protocol, prompt: 'cmdProtocol', fixed: true },
  { name: 'integrate', icon: ICONS.cmd_integrate, action: 'integrate', requires: 'references' },
  { name: 'clear', icon: ICONS.cmd_clear, action: 'clear' }
])

/** The command being typed: `/sum` → `'sum'`; null once the text is more than a command name. */
export function commandQuery (text) {
  const match = /^\/([a-z]*)$/i.exec(String(text ?? ''))
  return match ? match[1].toLowerCase() : null
}

/** Those of `commands` open to this speaker now, those starting with `query` first, then those containing it. */
export function matchCommands (query, { canStake = false, attached = 0, commands = CHAT_COMMANDS } = {}) {
  const open = commands.filter((command) =>
    (command.requires !== 'stake' || canStake) && (command.requires !== 'references' || attached > 0))
  const q = String(query ?? '').toLowerCase()
  return [
    ...open.filter((command) => command.name.startsWith(q)),
    ...open.filter((command) => !command.name.startsWith(q) && command.name.includes(q))
  ]
}

/** The i18n key of a prompt command's text, for whether thoughts are attached. */
export const promptKey = (command, attached) =>
  command.fixed || !attached ? command.prompt : `${command.prompt}Attached`
