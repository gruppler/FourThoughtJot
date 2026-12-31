<template>
  <div class="thought-composer column no-wrap">
    <composer-header v-if="!inline" :compact="compact" />

    <div v-if="composer.fieldErrors.form" data-test="form-error" class="text-negative jot-selectable" role="alert">
      {{ composer.fieldErrors.form }}
    </div>

    <div v-if="queued" data-test="queued" class="text-caption text-info" role="status">
      {{ t("Saved to the outbox. It will be sent when you are back online.") }}
    </div>

    <div v-if="!session.canStake" data-test="cannot-stake" class="text-caption text-warning">
      {{ t("Staking is not enabled for this account") }}
    </div>

    <thought-strip
      v-if="composer.replyTarget && !inline"
      data-test="reply-target"
      :type="composer.replyTarget.type"
      :icon="icons.reply"
      :caption="replyCaption"
    >
      {{ plain(composer.replyTarget.thought) || `#${composer.replyTarget.id}` }}
      <template #actions>
        <q-btn
          data-test="clear-reply"
          class="thought-strip__action"
          flat
          size="sm"
          :icon="icons.close"
          :aria-label="t('Cancel reply')"
          @click="composer.setReplyTarget(null)"
        />
      </template>
    </thought-strip>

    <transition-group
      ref="thoughtList"
      tag="div"
      class="thought-composer__thoughts column no-wrap"
      :css="false"
      @enter="growIn"
      @leave="foldAway"
    >
      <div
        v-for="(item, index) in items"
        :key="item.key"
        data-test="composer-thought"
        :data-key="item.key"
        class="thought-composer__thought column no-wrap"
        :class="{ 'thought-composer__thought--framed': several && item.active }"
        :data-active="item.active || undefined"
      >
        <template v-if="item.active">
          <div v-if="several" class="thought-composer__head row items-center no-wrap">
            <q-icon
              data-test="drag-thought"
              class="thought-composer__drag thought-composer__handle"
              :name="icons.drag"
              size="20px"
              role="img"
              :aria-label="t('Drag to reorder')"
            >
              <q-tooltip>{{ t("Drag to reorder") }}</q-tooltip>
            </q-icon>
            <div class="col text-caption text-grey-7">{{ t("thoughtOf", { n: index + 1, count: items.length }) }}</div>
            <q-btn
              data-test="remove-thought"
              class="thought-composer__remove"
              flat
              size="sm"
              :icon="icons.delete"
              :aria-label="t('Remove this thought')"
              :disable="composer.staking"
              @click="remove(item)"
            />
          </div>
          <type-picker :model-value="draft.type" @update:model-value="(type) => composer.update({ type })" />

          <reference-picker />

          <div class="thought-composer__field">
            <q-input
              :ref="setThoughtInput"
              data-test="thought"
              :model-value="draft.thought"
              :placeholder="t('Speak the truth...')"
              :hint="t('Write one concise, independently evaluable thought.')"
              :error="Boolean(composer.fieldErrors.thought)"
              :error-message="composer.fieldErrors.thought"
              :color="colors.ink"
              :readonly="composer.staking"
              outlined
              autogrow
              :autofocus="!several"
              @update:model-value="onThought"
              @keydown="onKeydown"
              @keyup="onCaret"
              @click="mention.update"
              @blur="mention.close"
            />
            <q-menu
              :model-value="mention.open.value"
              no-focus
              no-refocus
              no-parent-event
              fit
              anchor="bottom left"
              self="top left"
              @update:model-value="(shown) => shown || mention.close()"
            >
              <q-list dense data-test="mention-options" role="listbox" :aria-label="t('Mention a speaker')">
                <q-item v-if="mention.loading.value" data-test="mention-loading">
                  <q-item-section class="text-grey-7">{{ t("Loading speakers…") }}</q-item-section>
                </q-item>
                <q-item v-else-if="mention.failed.value" data-test="mention-failed">
                  <q-item-section class="text-grey-7">{{ t("Couldn't load speakers") }}</q-item-section>
                </q-item>
                <q-item
                  v-for="(speaker, i) in mention.options.value"
                  :key="speaker.key"
                  data-test="mention-option"
                  role="option"
                  clickable
                  :active="i === mention.active.value"
                  :aria-selected="i === mention.active.value"
                  @mousedown.prevent
                  @click="mention.choose(speaker)"
                >
                  <q-item-section>
                    <q-item-label>@{{ speaker.name }}</q-item-label>
                    <q-item-label v-if="!speaker.local" caption>{{ speaker.nodeName }}</q-item-label>
                  </q-item-section>
                </q-item>
              </q-list>
            </q-menu>
          </div>

          <div v-if="splittable" data-test="split-hint" class="thought-composer__split row items-center no-wrap" role="status">
            <q-icon :name="icons.info" size="18px" class="q-mr-sm" />
            <div class="col text-body2">{{ t("splitHint", { count: sentenceCount }) }}</div>
            <q-btn data-test="split" flat dense no-caps :color="colors.ink" :label="t('Split')" :disable="composer.staking" @click="composer.splitDraft()" />
            <q-btn
              v-if="reviewOffered"
              data-test="distill"
              flat
              dense
              no-caps
              :color="colors.ink"
              :label="t('Distill')"
              :loading="composer.distilling"
              :disable="composer.staking"
              @click="composer.distill()"
            >
              <q-tooltip>{{ t("distillTip", { name: irisName }) }}</q-tooltip>
            </q-btn>
          </div>

          <thought-sliders
            :verity="draft.verity"
            :valence="draft.valence"
            :disable-verity="draft.type === 'question'"
            :type="draft.type"
            @update:verity="(verity) => composer.update({ verity })"
            @update:valence="(valence) => composer.update({ valence })"
          />
        </template>
        <thought-strip
          v-else
          data-test="other-thought"
          class="thought-composer__other thought-composer__handle"
          :type="item.thought.type"
          :icon="item.thought.type"
          :caption="t('thoughtOf', { n: index + 1, count: items.length })"
          role="button"
          tabindex="0"
          :aria-label="t('Edit this thought')"
          @click="composer.focusThought(item.key)"
          @keydown.enter.self.prevent="composer.focusThought(item.key)"
          @keydown.space.self.prevent="composer.focusThought(item.key)"
        >
          <span :class="{ 'text-grey-6': !item.thought.thought.trim() }">{{ plain(item.thought.thought) || t("Empty thought") }}</span>
          <template #actions>
            <q-btn
              data-test="remove-thought"
              class="thought-strip__action"
              flat
              size="sm"
              :icon="icons.delete"
              :aria-label="t('Remove this thought')"
              :disable="composer.staking"
              @click.stop="remove(item)"
            />
          </template>
        </thought-strip>
        <div v-if="confirming === item.key" data-test="confirm-remove" class="thought-composer__confirm row items-center no-wrap" role="alert">
          <span class="col text-body2">{{ t("Remove this thought?") }}</span>
          <q-btn data-test="confirm-remove-yes" flat dense no-caps color="negative" :label="t('Remove')" @click="removeNow(item.key)" />
          <q-btn data-test="confirm-remove-no" flat dense no-caps :label="t('Keep')" @click="confirming = null" />
        </div>
      </div>
    </transition-group>

    <div class="row">
      <q-btn
        data-test="add-thought"
        flat
        no-caps
        dense
        padding="4px 8px"
        :icon="icons.add"
        :label="t('Add thought')"
        :disable="composer.staking"
        @click="add"
      />
    </div>

    <div class="thought-composer__actions row items-center justify-end">
      <composer-reset />
      <q-space />
      <q-btn
        data-test="suggest"
        class="jot-action"
        no-wrap
        outline
        no-caps
        :color="colors.ink"
        :label="t('Suggest')"
        :loading="composer.suggesting"
        :disable="!hasThought"
        @click="composer.suggest()"
      />
      <q-btn
        v-if="several"
        data-test="stake-all"
        class="jot-action"
        no-wrap
        unelevated
        no-caps
        :color="colors.color"
        :text-color="colors.textColor"
        :label="t('stakeAll', { count: items.length })"
        :loading="composer.staking"
        :disable="!canStakeAll"
        @click="askToStake(true)"
      />
      <q-btn-group v-else unelevated class="thought-composer__stake">
        <q-btn
          data-test="stake"
          class="jot-action"
          no-wrap
          unelevated
          no-caps
          :color="colors.color"
          :text-color="colors.textColor"
          :label="reviewMode ? t('Review') : t('Stake')"
          :loading="composer.staking || composer.reviewing"
          :disable="!canSubmit"
          @click="stake"
        >
          <q-tooltip>{{ reviewMode ? t("reviewTip", { name: irisName }) : t("Post this thought immediately") }}</q-tooltip>
        </q-btn>
        <q-btn
          v-if="reviewOffered"
          data-test="stake-mode"
          class="thought-composer__caret"
          unelevated
          :color="colors.color"
          :text-color="colors.textColor"
          :icon="icons.arrow_drop_down"
          :aria-label="t('Choose stake action')"
          :disable="!canSubmit || composer.staking || composer.reviewing"
        >
          <q-menu anchor="bottom right" self="top right">
            <q-list>
              <q-item
                v-close-popup
                clickable
                data-test="stake-mode-switch"
                @click="switchMode"
              >
                <q-item-section>{{ composer.irisReview ? t("Stake directly") : t("Review") }}</q-item-section>
              </q-item>
            </q-list>
          </q-menu>
        </q-btn>
      </q-btn-group>
    </div>

    <review-dialog
      v-if="pendingReview"
      :model-value="reviewOpen"
      :thought="draft.thought"
      :mine="pendingReview.mine"
      :iris="pendingReview.iris"
      :reason="pendingReview.reason"
      :iris-name="irisName"
      :allows-tier="composer.allowsTier"
      @update:model-value="setReviewOpen"
      @commit="commitReview"
    />

    <confirm-stake
      :model-value="confirmingStake"
      :title="confirmingAll ? t('stakeAllConfirm', { count: items.length }, items.length) : t('Stake this thought?')"
      :action="confirmingAll ? t('stakeAll', { count: items.length }) : t('Stake')"
      :color="colors.color"
      :text-color="colors.textColor"
      @update:model-value="setConfirmingStake"
      @confirm="confirmed"
    >
      <div class="column thought-composer__confirm-list">
        <thought-strip
          v-for="item in confirmingAll ? items : items.filter((i) => i.active)"
          :key="item.key"
          data-test="confirm-stake-thought"
          :type="item.thought.type"
          :icon="icons[item.thought.type]"
          full
        >
          {{ plain(item.thought.thought) }}
        </thought-strip>
      </div>
    </confirm-stake>
  </div>
</template>

<script>
import { computed, defineComponent, nextTick, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useIrisName } from "src/composables/iris-name.js";
import { useComposerStore } from "stores/composer";
import { useSessionStore } from "stores/session";
import ThoughtSliders from "components/ThoughtSliders.vue";
import ReferencePicker from "components/ReferencePicker.vue";
import TypePicker from "components/TypePicker.vue";
import ComposerHeader from "components/ComposerHeader.vue";
import ComposerReset from "components/ComposerReset.vue";
import ThoughtStrip from "components/ThoughtStrip.vue";
import ReviewDialog from "components/ReviewDialog.vue";
import ConfirmStake from "components/ConfirmStake.vue";
import { useSettingsStore } from "stores/settings";
import { useRouteDialog } from "src/composables/route-dialog.js";
import { typeColor } from "src/utils/type-color.js";
import { mentionText } from "src/utils/mentions.js";
import { speakerName } from "src/utils/speaker-name.js";
import { useMentionNames } from "src/composables/mention-names.js";
import { useMentionPicker } from "src/composables/mention-picker.js";
import { useCapabilitiesStore } from "src/stores/capabilities.js";
import ICONS from "src/icons.js";
import { sentences } from "src/utils/sentences.js";
import { foldAway, growIn, resizeFrom, SETTLE_MS } from "src/utils/height-transition.js";
import { useDraggable } from "vue-draggable-plus";

/**
 * The composer shared by the app and the extension popup: one or more
 * thoughts that share a domain, a tier and a reply target. The thought being
 * edited shows the whole form; the others show as strips that open on a
 * click. Text of more than one sentence offers to Split it (at Rhizome's
 * sentence ends) or, where Iris is available, to Distill it. One thought
 * stakes (or goes to review) as before; several stake together with Stake
 * all. Ctrl or Cmd+Enter in the thought stakes. Every control takes the
 * colour of the type being edited. `compact` (the popup) shows the tiers as
 * icons. `inline` (a reply under its thought's card) leaves out the domain,
 * the tier and the reply target: the card shows all three, and a reply takes
 * its thought's. Emits `staked(entry)` for each thought staked, and `queued()` after
 * a stake run that put thoughts in the outbox, which a notice confirms until
 * the thought changes.
 */
export default defineComponent({
  name: "ThoughtComposer",
  components: { ComposerHeader, ComposerReset, ThoughtSliders, ReferencePicker, TypePicker, ThoughtStrip, ReviewDialog, ConfirmStake },
  props: {
    compact: { type: Boolean, default: false },
    inline: { type: Boolean, default: false },
  },
  emits: ["staked", "queued"],
  setup(_, { emit }) {
    const { t } = useI18n();
    const nameOf = useMentionNames();
    const plain = (text) => mentionText(text, nameOf);
    const composer = useComposerStore();
    const session = useSessionStore();
    composer.load();

    const draft = computed(() => composer.draft);
    const colors = computed(() => typeColor(draft.value.type));
    const queued = ref(false);
    watch(() => draft.value.thought, (thought) => {
      if (thought) queued.value = false;
    });

    function confirmQueued() {
      queued.value = true;
      emit("queued");
    }
    const hasThought = computed(() => Boolean(draft.value.thought.trim()));
    const canSubmit = computed(() => session.canStake && hasThought.value);

    // Every thought in order; the one being edited is the draft.
    const items = computed(() => {
      const list = composer.others.map((thought) => ({ key: thought.key, thought, active: false }));
      list.splice(composer.activeIndex, 0, { key: composer.draftKey, thought: draft.value, active: true });
      return list;
    });
    const several = computed(() => items.value.length > 1);
    const canStakeAll = computed(
      () => session.canStake && items.value.every((item) => item.thought.thought.trim())
    );
    const sentenceCount = computed(() => sentences(draft.value.thought).length);
    const splittable = computed(() => sentenceCount.value > 1);

    // A thought with text asks before it goes; an empty one goes at once.
    const confirming = ref(null);
    function removeNow(key) {
      confirming.value = null;
      composer.removeThought(key);
    }
    function remove(item) {
      if (item.thought.thought.trim()) confirming.value = item.key;
      else removeNow(item.key);
    }

    function add() {
      composer.addThought();
    }

    // As in Rhizome: review needs a model this account may use, and for a
    // private thought, leave for outside models unless local ones are allowed.
    const irisName = useIrisName();
    const reviewOffered = computed(() => {
      const access = session.access ?? {};
      const models = access.use_subscription_models || access.use_local_models || access.use_paid_models;
      if (!models) return false;
      if (draft.value.tier !== "private") return true;
      return access.use_local_models === true || session.privateProcessing?.allow_external === true;
    });
    const reviewMode = computed(() => reviewOffered.value && composer.irisReview);
    const pendingReview = ref(null);
    const { open: reviewOpen, setOpen: setReviewOpen } = useRouteDialog("review");
    // Iris's labels are not kept, so a review left open by a reload has nothing to show.
    // When another thought opens for editing, the one that was open folds to
    // a strip as it opens: each eases from the height it had to its new one.
    const thoughtList = ref(null);
    const thoughtEls = () => [...(thoughtList.value?.$el?.querySelectorAll?.(":scope > [data-key]") ?? [])];
    watch(
      () => composer.draftKey,
      () => {
        const before = new Map(thoughtEls().map((el) => [el.dataset.key, el.offsetHeight]));
        nextTick(() => {
          for (const el of thoughtEls()) if (before.has(el.dataset.key)) resizeFrom(el, before.get(el.dataset.key));
          // Focusing would scroll to the field mid-animation: focus in place,
          // then bring the opened thought into view once it has settled.
          thoughtInput.value?.getNativeElement?.()?.focus({ preventScroll: true });
          const key = String(composer.draftKey);
          setTimeout(() => thoughtEls().find((el) => el.dataset.key === key)?.scrollIntoView?.({ block: "nearest", behavior: "smooth" }), SETTLE_MS);
        });
      },
      { flush: "pre" },
    );

    // Drag a strip, or the open thought by its handle, to reorder. Sortable
    // moves the element; it goes back at once and the store reorders, so Vue
    // stays in charge of the DOM.
    // (With a list, the library calls customUpdate; without one, it would not.)
    useDraggable(
      computed(() => thoughtList.value?.$el),
      items,
      computed(() => ({
        disabled: !several.value || composer.staking,
        animation: 150,
        handle: ".thought-composer__handle",
        filter: ".q-btn",
        preventOnFilter: false,
        delay: 200,
        delayOnTouchOnly: true,
        ghostClass: "thought-composer__ghost",
        customUpdate({ from, item, oldIndex, newIndex }) {
          item.remove();
          from.insertBefore(item, from.children[oldIndex] ?? null);
          composer.moveThought(Number(item.dataset.key), newIndex);
        },
      })),
    );

    onMounted(() => {
      if (reviewOpen.value && !pendingReview.value) setReviewOpen(false);
    });

    async function runReview() {
      try {
        const result = await composer.review();
        if (!result) return;
        pendingReview.value = result;
        setReviewOpen(true);
      } catch (err) {
        composer.fieldErrors = { form: t("irisFailed", { name: irisName.value, error: err.message }) };
      }
    }

    async function commitReview(labels) {
      await setReviewOpen(false);
      composer.update({ ...labels, iris_assessment_receipt: pendingReview.value?.receipt ?? null });
      await stakeDirectly();
    }

    // Choosing the other action remembers it and runs it, as in Rhizome.
    function switchMode() {
      composer.setIrisReview(!composer.irisReview);
      stake();
    }

    async function stake() {
      if (!canSubmit.value) return;
      if (reviewMode.value) return runReview();
      return askToStake(false);
    }

    // A direct stake asks first, unless the speaker turned that off.
    const settings = useSettingsStore();
    const { open: confirmingStake, setOpen: setConfirmingStake } = useRouteDialog("confirm-stake");
    const confirmingAll = ref(false);
    function askToStake(all) {
      if (all ? !canStakeAll.value : !canSubmit.value) return;
      if (!settings.confirmStakes) return all ? stakeAll() : stakeDirectly();
      confirmingAll.value = all;
      setConfirmingStake(true);
    }
    async function confirmed() {
      const all = confirmingAll.value;
      await setConfirmingStake(false);
      return all ? stakeAll() : stakeDirectly();
    }

    async function stakeDirectly() {
      if (!canSubmit.value) return;
      try {
        const entry = await composer.stakeOne();
        if (entry?.queued) confirmQueued();
        else if (entry) emit("staked", entry);
      } catch {}
    }

    // Typing `@` offers the speakers of this node and its peers, where the node takes mentions.
    const capabilities = useCapabilitiesStore();
    capabilities.load();
    // A ref inside v-for collects an array; only the active thought has the
    // field, so a function ref keeps the one that is mounted.
    const thoughtInput = ref(null);
    const setThoughtInput = (el) => {
      if (el) thoughtInput.value = el;
    };
    const mention = useMentionPicker({
      field: () => thoughtInput.value?.getNativeElement?.(),
      text: () => draft.value.thought,
      pick: (speaker, text) => composer.addMention(speaker, text),
      enabled: () => capabilities.has("mentions") && !composer.staking,
    });

    async function onThought(thought) {
      composer.update({ thought });
      await nextTick();
      mention.update();
    }

    // The caret moving (arrows, Home, End) can enter or leave an `@name`.
    function onCaret(event) {
      if (!["ArrowDown", "ArrowUp", "Enter", "Tab", "Escape"].includes(event.key)) mention.update();
    }

    function onKeydown(event) {
      if (mention.keydown(event)) return;
      if (event.key !== "Enter" || (!event.ctrlKey && !event.metaKey)) return;
      event.preventDefault();
      if (several.value) askToStake(true);
      else stake();
    }

    // Each thought staked is reported, even when a later one fails; that one
    // stays open with its error, followed by the rest.
    async function stakeAll() {
      if (!canStakeAll.value) return;
      const { staked, queued: count } = await composer.stakeAll();
      for (const entry of staked) emit("staked", entry);
      if (count) confirmQueued();
    }

    const replyCaption = computed(() => {
      const speaker = composer.replyTarget?.speaker;
      return speaker ? t("Replying to {name}", { name: speakerName(speaker) }) : t("Replying to");
    });

    return {
      thoughtInput,
      setThoughtInput,
      mention,
      onThought,
      onCaret,
      onKeydown,
      t,
      plain,
      icons: ICONS,
      irisName,
      reviewOffered,
      reviewMode,
      pendingReview,
      reviewOpen,
      setReviewOpen,
      commitReview,
      switchMode,
      replyCaption,
      composer,
      session,
      draft,
      colors,
      queued,
      hasThought,
      canSubmit,
      stake,
      stakeAll,
      askToStake,
      confirmingStake,
      setConfirmingStake,
      confirmingAll,
      confirmed,
      items,
      several,
      canStakeAll,
      sentenceCount,
      splittable,
      confirming,
      remove,
      removeNow,
      add,
      growIn,
      foldAway,
      thoughtList,
    };
  },
});
</script>

<style scoped>
.thought-composer {
  gap: 12px;
  min-width: 0;
}
/* Sized by its own width, not the screen's: a reply's composer is inset. */
.thought-composer__actions {
  gap: 8px;
  container-type: inline-size;
}
/* Where the row is narrow, Reset is an icon and the buttons are slimmer. Its
   label stays for screen readers. What still doesn't fit wraps. */
@container (max-width: 400px) {
  .thought-composer__actions :deep(.jot-action) {
    padding: 0 12px;
  }
  .thought-composer__actions :deep(.composer-reset) {
    padding: 0 8px;
  }
  .thought-composer__actions :deep(.composer-reset .q-icon) {
    margin: 0;
  }
  .thought-composer__actions :deep(.composer-reset .block) {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .thought-composer__caret {
    padding: 0 8px;
  }
}
/* Each thought carries its own space below, so a folding one takes it along;
   the list gives back the last one's, which the column's gap provides. */
.thought-composer__thoughts {
  margin-bottom: -12px;
}
.thought-composer__thought {
  gap: 12px;
  padding-bottom: 12px;
}
/* With several thoughts, the one being edited is framed. */
.thought-composer__thought--framed {
  padding: 8px 12px 12px;
  margin-bottom: 12px;
  border: 1px solid rgba(127, 127, 127, 0.35);
  border-radius: 8px;
}
.thought-composer__other {
  cursor: pointer;
}
.thought-composer__head {
  gap: 4px;
  margin: -4px -8px 0 -6px;
}
.thought-composer__drag {
  cursor: grab;
  opacity: 0.6;
}
.thought-composer__remove {
  min-width: 40px;
  min-height: 36px;
}
.thought-composer__ghost {
  opacity: 0.4;
}
.thought-composer__split,
.thought-composer__confirm {
  gap: 4px;
  padding: 4px 8px 4px 12px;
  border-radius: 4px;
}
.thought-composer__split {
  background: rgba(127, 127, 127, 0.12); /* translucent-ok: on the compose dialog */
}
.thought-composer__confirm {
  background: rgba(193, 0, 21, 0.08); /* translucent-ok: on the compose dialog */
}
.thought-composer__confirm-list {
  gap: 4px;
}
</style>
