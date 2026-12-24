import { useFeedStore } from 'src/stores/feed.js'
import { useThreadStore } from 'src/stores/thread.js'
import { speakerName } from 'src/utils/speaker-name.js'

/**
 * Names a mentioned user from the thoughts loaded in the feed and the open
 * thread: a thought staked through Discord keeps its author's Discord id as
 * `user_id`, beside their `username`.
 */
export function useMentionNames () {
  const feed = useFeedStore()
  const thread = useThreadStore()
  return (id) => {
    for (const source of [thread.nodes, feed.byId]) {
      for (const entry of Object.values(source ?? {})) {
        if (String(entry?.user_id) === id && (entry.local_username || entry.username)) return speakerName(entry.local_username || entry.username)
      }
    }
    return null
  }
}
