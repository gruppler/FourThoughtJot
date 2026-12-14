import { onBeforeUnmount, ref, watch } from 'vue'
import { useComposerStore } from 'src/stores/composer.js'
import { useThreadStore } from 'src/stores/thread.js'

const same = (a, b) => a !== null && a !== undefined && String(a) === String(b)

/**
 * Reply and Vote opened in place under a thought card, shared by the feed and
 * the thread page. Only one of them is open at a time, on one card: opening
 * either folds the other, and pressing it again on the same card folds it.
 * Vote waits while a reply's stake runs, so the reply can report. A reply folded, or
 * left by unmounting, without a stake drops its reply target, so the next
 * compose is not a reply. Reply waits while a stake runs, and a stake that
 * clears the reply target folds the composer once it reports.
 */
export function useInlineActions () {
  const composer = useComposerStore()
  const thread = useThreadStore()
  const replyingId = ref(null)
  const votingId = ref(null)

  const isReplying = (entry) => same(replyingId.value, entry?.id)
  const isVoting = (entry) => same(votingId.value, entry?.id)

  function closeReply () {
    replyingId.value = null
  }

  function abandonReply () {
    if (replyingId.value !== null && !composer.staking) composer.setReplyTarget(null)
    closeReply()
  }

  function reply (entry) {
    if (composer.staking) return
    if (isReplying(entry)) {
      abandonReply()
      return
    }
    votingId.value = null
    composer.setReplyTarget(entry)
    replyingId.value = entry.id
  }

  /** Opens voting on `entry`, or folds it when already open. */
  function vote (entry) {
    if (isVoting(entry)) {
      votingId.value = null
      return
    }
    if (replyingId.value !== null && composer.staking) return
    abandonReply()
    thread.remember(entry)
    votingId.value = entry.id
  }

  /** Opens voting on the thought `id` without toggling. */
  function openVote (id) {
    if (replyingId.value !== null && composer.staking) return
    abandonReply()
    votingId.value = id
  }

  function closeAll () {
    abandonReply()
    votingId.value = null
  }

  watch(() => composer.replyTarget, (target) => {
    if (!target && !composer.staking) closeReply()
  }, { flush: 'sync' })

  onBeforeUnmount(abandonReply)

  return { replyingId, votingId, isReplying, isVoting, reply, vote, openVote, closeReply, abandonReply, closeAll }
}
