<template>
  <div class="thought-composer column q-gutter-sm">
    <q-btn-toggle
      data-test="type"
      :model-value="draft.type"
      :options="typeOptions"
      :toggle-color="draft.type"
      no-caps
      spread
      stack
      @update:model-value="(type) => composer.update({ type })"
    />

    <div v-if="!compact" class="row justify-end">
      <q-btn-toggle
        data-test="mode"
        v-model="composer.mode"
        :options="modeOptions"
        size="sm"
        no-caps
        dense
      />
    </div>

    <div v-if="composer.fieldErrors.form" data-test="form-error" class="text-negative" role="alert">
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
      <div v-if="composer.replyTarget" data-test="reply-target" class="row items-center no-wrap q-gutter-xs">
        <span class="text-caption">{{ t("Replying to") }}</span>
        <span class="col ellipsis text-caption text-italic">
          {{ composer.replyTarget.thought || `#${composer.replyTarget.id}` }}
        </span>
        <q-btn
          data-test="clear-reply"
          flat
          round
          dense
          size="sm"
          icon="close"
          :aria-label="t('Cancel reply')"
          @click="composer.setReplyTarget(null)"
        />
      </div>

      <q-input
        data-test="thought"
        :model-value="draft.thought"
        :placeholder="t('Speak the truth...')"
        :hint="t('Write one concise, independently evaluable thought.')"
        :error="Boolean(composer.fieldErrors.thought)"
        :error-message="composer.fieldErrors.thought"
        :color="draft.type"
        :readonly="composer.staking"
        autogrow
        autofocus
        @update:model-value="(thought) => composer.update({ thought })"
        @keydown.enter="onEnter"
      />

      <thought-sliders
        :verity="draft.verity"
        :valence="draft.valence"
        :disable-verity="draft.type === 'question'"
        :color="draft.type"
        @update:verity="(verity) => composer.update({ verity })"
        @update:valence="(valence) => composer.update({ valence })"
      />

      <reference-picker />

      <div class="row items-center q-gutter-sm">
        <q-btn-toggle
          data-test="tier"
          :model-value="draft.tier"
          :options="tierOptions"
          size="sm"
          dense
          @update:model-value="(tier) => composer.update({ tier })"
        />
        <q-select
          v-if="!compact"
          data-test="domain"
          class="col"
          :model-value="draft.domain"
          :options="domainOptions"
          :label="t('Domain')"
          emit-value
          map-options
          dense
          outlined
          @update:model-value="(domain) => composer.update({ domain })"
        />
      </div>

      <div class="row justify-end q-gutter-sm">
        <q-btn
          data-test="suggest"
          flat
          :label="t('Suggest')"
          :loading="composer.suggesting"
          :disable="!hasThought"
          @click="composer.suggest()"
        />
        <q-btn
          data-test="stake"
          color="primary"
          :label="t('Stake')"
          :loading="composer.staking"
          :disable="!canSubmit"
          @click="stake"
        />
      </div>
    </template>
  </div>
</template>

<script>
import { computed, defineComponent, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useComposerStore } from "stores/composer";
import { useSessionStore } from "stores/session";
import { ALLOWED_DOMAINS, ALLOWED_TIERS, ALLOWED_TYPES } from "src/constants/fourthought.js";
import ThoughtSliders from "components/ThoughtSliders.vue";
import ReferencePicker from "components/ReferencePicker.vue";
import MultiStakeEditor from "components/MultiStakeEditor.vue";

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);

/**
 * The composer shared by the app and the extension popup. Ctrl or Cmd+Enter
 * in the thought stakes. `compact` drops the domain select and the
 * single/multi switch. Emits `staked(entry)` for each thought staked, and
 * `queued()` after a stake run that put thoughts in the outbox, which a
 * notice confirms until the thought changes.
 */
export default defineComponent({
  name: "ThoughtComposer",
  components: { ThoughtSliders, ReferencePicker, MultiStakeEditor },
  props: {
    compact: { type: Boolean, default: false },
  },
  emits: ["staked", "queued"],
  setup(_, { emit }) {
    const { t } = useI18n();
    const composer = useComposerStore();
    const session = useSessionStore();
    composer.load();

    const draft = computed(() => composer.draft);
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

    const typeOptions = computed(() =>
      ALLOWED_TYPES.map((value) => ({ value, label: t(capitalize(value)), icon: value }))
    );
    const tierOptions = computed(() =>
      ALLOWED_TIERS.map((value) => ({ value, icon: value, attrs: { "aria-label": t(capitalize(value)) } }))
    );
    const domainOptions = computed(() =>
      ALLOWED_DOMAINS.map((value) => ({ value, label: t(capitalize(value)) }))
    );
    const modeOptions = computed(() => [
      { value: "single", label: t("Single") },
      { value: "multi", label: t("Multi") },
    ]);

    async function stake() {
      if (!canSubmit.value) return;
      try {
        const entry = await composer.stakeOne();
        if (entry?.queued) confirmQueued();
        else if (entry) emit("staked", entry);
      } catch {}
    }

    function onEnter(event) {
      if (!event.ctrlKey && !event.metaKey) return;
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

    return {
      t,
      composer,
      session,
      draft,
      queued,
      hasThought,
      canSubmit,
      typeOptions,
      tierOptions,
      domainOptions,
      modeOptions,
      stake,
      onEnter,
      multiDone,
    };
  },
});
</script>
