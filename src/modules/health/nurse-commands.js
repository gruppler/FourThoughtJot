import ICONS from 'src/icons.js'

/*
 * The Nurse's slash commands, as `CHAT_COMMANDS` has Iris's. The Nurse notes,
 * looks things up, and explains; what it all means is the Doctor's work, so
 * none of these asks for that.
 */
const command = (name, icon, rest) => {
  const key = `health.cmd${name[0].toUpperCase()}${name.slice(1)}`
  return { name, icon, prompt: key, help: `${key}Help`, ...rest }
}

export const NURSE_COMMANDS = Object.freeze([
  command('recap', ICONS.cmd_recap, { fixed: true }),
  command('compare', ICONS.cmd_challenge, { fixed: true }),
  command('gaps', ICONS.question, { fixed: true }),
  command('note', ICONS.cmd_stake),
  command('explain', ICONS.cmd_protocol),
  command('visit', ICONS.cmd_visit, { fixed: true }),
  { name: 'clear', icon: ICONS.cmd_clear, action: 'clear' }
])
