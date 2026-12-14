<template>
  <div class="thought-composer column no-wrap">
    <composer-header :compact="compact" />

    <div v-if="composer.fieldErrors.form" data-test="form-error" class="text-negative jot-selectable" role="alert">
      {{ composer.fieldErrors.form }}
    </div>

    <div v-if="queued" data-test="queued" class="text-caption text-info" role="status">
      {{ t("Saved to the outbox. It will be sent when you are back online.") }}
    </div>

    <div v-if="!session.canStake" data-test="cannot-stake" class="text-caption text-warning">
      {{ t("Staking is not enabled for this account") }}
    </div>

    <multi-stake-editor
      v-if="composer.mode === 'multi' && !compact"
      :disable="!session.canStake"
      @done="multiDone"
    />

    <template v-else>
      <thought-strip
        v-if="composer.replyTarget"
        data-test="reply-target"
        :type="composer.replyTarget.type"
        :icon="icons.reply"
        :caption="replyCaption"
      >
        {{ plain(composer.replyTarget.thought) || `#${composer.replyTarget.id}` }}
        <template #actions>
          <q-btn
            data-test="clear-reply"
            flat
            round
            dense
            size="sm"
            :icon="icons.close"
            :aria-label="t('Cancel reply')"
            @click="composer.setReplyTarget(null)"
          />
        </template>
      </thought-strip>

      <reference-picker />

      <div class="thought-composer__field">
      <q-input
        ref="thoughtInput"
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
        autofocus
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

      <thought-sliders
        :verity="draft.verity"
        :valence="draft.valence"
        :disable-verity="draft.type === 'question'"
        :type="draft.type"
        @update:verity="(verity) => composer.update({ verity })"
        @update:valence="(valence) => composer.update({ valence })"
      />


      <q-btn-toggle
        data-test="tier"
        class="jot-segmented jot-h44"
        :model-value="draft.tier"
        :options="tierOptions"
        :toggle-color="colors.color"
        :toggle-text-color="colors.textColor"
        unelevated
        no-caps
        spread
        @update:model-value="(tier) => composer.update({ tier })"
      />
      <div v-if="composer.tierLimit && composer.tierLimit !== 'global'" data-test="tier-limit" class="text-caption text-grey">
        {{ t("replyTierLimit", { tier: tierLimitLabel }) }}
      </div>

      <div class="thought-composer__actions row items-center no-wrap">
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
        <q-btn-group unelevated class="thought-composer__stake">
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
    </template>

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
  </div>
</template>

<script>
import { computed, defineComponent, nextTick, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useComposerStore } from "stores/composer";
import { useSessionStore } from "stores/session";
import { ALLOWED_TIERS } from "src/constants/fourthought.js";
import ThoughtSliders from "components/ThoughtSliders.vue";
import ReferencePicker from "components/ReferencePicker.vue";
import MultiStakeEditor from "components/MultiStakeEditor.vue";
import ComposerHeader from "components/ComposerHeader.vue";
import ComposerReset from "components/ComposerReset.vue";
import ThoughtStrip from "components/ThoughtStrip.vue";
import ReviewDialog from "components/ReviewDialog.vue";
import { useRouteDialog } from "src/composables/route-dialog.js";
import { typeColor } from "src/utils/type-color.js";
import { mentionText } from "src/utils/mentions.js";
import { useMentionNames } from "src/composables/mention-names.js";
import { useMentionPicker } from "src/composables/mention-picker.js";
import { useCapabilitiesStore } from "src/stores/capabilities.js";
import ICONS from "src/icons.js";

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);

/**
 * The composer shared by the app and the extension popup. Ctrl or Cmd+Enter
 * in the thought stakes. Every control takes the colour of the selected
 * type. `compact` drops the domain select and the single/multi switch.
 * Emits `staked(entry)` for each thought staked, and `queued()` after a
 * stake run that put thoughts in the outbox, which a notice confirms until
 * the thought changes.
 */
export default defineComponent({
  name: "ThoughtComposer",
  components: { ComposerHeader, ComposerReset, ThoughtSliders, ReferencePicker, MultiStakeEditor, ThoughtStrip, ReviewDialog },
  props: {
    compact: { type: Boolean, default: false },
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

    const tierLimitLabel = computed(() => (composer.tierLimit ? t(capitalize(composer.tierLimit)) : ""));
    // A reply cannot be more visible than its parent, so wider tiers are off.
    const tierOptions = computed(() =>
      ALLOWED_TIERS.map((value) => ({
        value,
        icon: value,
        label: t(capitalize(value)),
        disable: !composer.allowsTier(value),
        attrs: { "data-tier": value },
      }))
    );

    // As in Rhizome: review needs a model this account may use, and for a
    // private thought, leave for outside models unless local ones are allowed.
    const irisName = "Iris";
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
        composer.fieldErrors = { form: t("irisFailed", { name: irisName, error: err.message }) };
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
      return stakeDirectly();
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
    const thoughtInput = ref(null);
    const mention = useMentionPicker({
      field: () => thoughtInput.value?.getNativeElement?.() ?? null,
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
      stake();
    }

    // A run that stopped at a failing row leaves that row on screen, so only a
    // complete run reports its entries and returns to single mode.
    function multiDone({ staked, queued: count, failed }) {
      if (failed) return;
      for (const entry of staked) emit("staked", entry);
      if (count) confirmQueued();
      composer.mode = "single";
    }

    const replyCaption = computed(() => {
      const speaker = composer.replyTarget?.speaker;
      return speaker ? t("Replying to {name}", { name: speaker }) : t("Replying to");
    });

    return {
      thoughtInput,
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
      tierOptions,
      tierLimitLabel,
      stake,
      multiDone,
    };
  },
});
</script>

<style scoped>
.thought-composer {
  gap: 12px;
  min-width: 0;
}
.thought-composer__actions {
  gap: 8px;
}
</style>
