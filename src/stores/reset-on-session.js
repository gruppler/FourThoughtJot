import { watch } from 'vue'
import { useSessionStore } from 'src/stores/session.js'
import { useFeedStore } from 'src/stores/feed.js'
import { useFeedPositionStore } from 'src/stores/feed-position.js'
import { useThreadStore } from 'src/stores/thread.js'
import { useComposerStore } from 'src/stores/composer.js'
import { useVoteSummariesStore } from 'src/stores/vote-summaries.js'
import { useChatStore } from 'src/stores/chat.js'
import { useChatDocumentsStore } from 'src/stores/chat-documents.js'
import { useNodeEventsStore } from 'src/stores/node-events.js'
import { useNotificationsStore } from 'src/stores/notifications.js'
import { useSpeakerGroupsStore } from 'src/stores/speaker-groups.js'
import { useCapabilitiesStore } from 'src/stores/capabilities.js'
import { forgetThreadPlaces } from 'src/composables/thread-scroll.js'
import { forgetPlaces } from 'src/utils/places.js'
import { useMentionableStore } from 'src/stores/mentionable.js'
import { useNotificationSettingsStore } from 'src/stores/notification-settings.js'
import { useAdminStore } from 'src/stores/admin.js'
import { useModulesStore } from 'src/stores/modules.js'
import { useFeedReferencesStore } from 'src/stores/feed-references.js'

/**
 * Resets the account-scoped stores (the feed and the place in it, the open thread, the
 * vote summaries, the chat, the notifications and the speaker groups) whenever
 * the session leaves `authenticated`, the signed-in speaker changes, or the
 * home node changes, so nothing loaded for one account is shown to the next.
 *
 * The composer keeps its draft through a session that ends and comes back
 * for the same speaker on the same node. It forgets it when a speaker other
 * than the last one seen signs in, or the node moves from one to another;
 * learning the first speaker or node is no change. A logout learned from
 * another context (`session.forgetLocal()`) forgets it before the session is
 * cleared, so no pending save can write it back.
 *
 * Returns the function that stops watching.
 */
export function resetOnSessionChange () {
  const session = useSessionStore()
  const feed = useFeedStore()
  const thread = useThreadStore()
  const composer = useComposerStore()
  const summaries = useVoteSummariesStore()
  const chat = useChatStore()
  const notifications = useNotificationsStore()
  const groups = useSpeakerGroupsStore()
  const capabilities = useCapabilitiesStore()
  const reset = () => {
    capabilities.reset()
    useAdminStore().reset()
    useModulesStore().reset()
    groups.reset()
    chat.reset()
    useChatDocumentsStore().reset()
    notifications.reset()
    useNodeEventsStore().reset()
    feed.reset()
    useFeedPositionStore().reset()
    useFeedReferencesStore().reset()
    thread.reset()
    forgetThreadPlaces()
    useMentionableStore().reset()
    useNotificationSettingsStore().reset()
    summaries.reset()
  }
  let speaker = session.account?.speaker?.speaker_id ?? null
  let node = session.nodeUrl ?? null
  const stops = [
    session.$onAction(({ name }) => {
      if (name === 'forgetLocal') composer.forgetAccount()
    }),
    watch(() => session.status, (status, previous) => {
      if (previous === 'authenticated' && status !== 'authenticated') {
        reset()
        // A refresh keeps the reader's places; signing out does not.
        forgetPlaces()
      }
    }, { flush: 'sync' }),
    watch(() => session.account?.speaker?.speaker_id, (id) => {
      reset()
      if (!id) return
      if (speaker && id !== speaker) composer.forgetAccount()
      speaker = id
    }, { flush: 'sync' }),
    watch(() => session.nodeUrl, (url) => {
      reset()
      if (!url) return
      if (node && url !== node) composer.forgetAccount()
      node = url
    }, { flush: 'sync' })
  ]
  return () => stops.forEach((stop) => stop())
}
