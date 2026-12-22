<template>
  <q-dialog :model-value="modelValue" @update:model-value="(open) => $emit('update:modelValue', open)">
    <q-card data-test="review" class="review-dialog" style="width: min(520px, 96vw)">
      <q-card-section class="row items-center no-wrap q-pb-sm">
        <div class="text-h6">{{ t("Confirm stake") }}</div>
        <q-space />
        <q-btn v-close-popup flat round dense :icon="icons.close" :aria-label="t('Close')" />
      </q-card-section>

      <q-card-section class="q-pt-none jot-stack">
        <thought-strip :type="current.type" full>{{ thought }}</thought-strip>

        <q-btn-toggle
          data-test="review-side"
          :model-value="side"
          spread
          no-caps
          unelevated
          toggle-color="primary"
          toggle-text-color="on-primary"
          :options="[
            { value: 'iris', label: t('Use {name}\'s', { name: irisName }) },
            { value: 'mine', label: t('Use mine') },
          ]"
          @update:model-value="(value) => (side = value)"
        />

        <div v-if="side === 'iris' && reason" data-test="review-reason" class="text-body2 jot-selectable">
          <span class="text-weight-medium">{{ t("{name} on the type:", { name: irisName }) }}</span> {{ reason }}
        </div>

        <q-btn-toggle
          data-test="review-type"
          :model-value="current.type"
          spread
          no-caps
          unelevated
          dense
          :toggle-color="colors.color"
          :toggle-text-color="colors.textColor"
          :options="typeOptions"
          @update:model-value="(type) => edit({ type })"
        />
        <thought-sliders
          :verity="current.verity"
          :valence="current.valence"
          :disable-verity="current.type === 'question'"
          :type="current.type"
          @update:verity="(verity) => edit({ verity })"
          @update:valence="(valence) => edit({ valence })"
        />
        <div class="row q-col-gutter-sm">
          <q-select
            data-test="review-domain"
            class="col-6"
            :model-value="current.domain"
            :options="domainOptions"
            :label="t('Domain')"
            emit-value
            map-options
            dense
            outlined
            @update:model-value="(domain) => edit({ domain })"
          />
          <q-select
            data-test="review-tier"
            class="col-6"
            :model-value="current.tier"
            :options="tierOptions"
            :label="t('Tier')"
            emit-value
            map-options
            dense
            outlined
            @update:model-value="(tier) => edit({ tier })"
          />
        </div>
      </q-card-section>

      <q-card-actions align="right">
        <q-btn v-close-popup data-test="review-cancel" flat no-caps :label="t('Cancel')" />
        <q-btn
          data-test="review-commit"
          unelevated
          no-caps
          :color="colors.color"
          :text-color="colors.textColor"
          :label="t('Commit stake')"
          @click="$emit('commit', { ...current })"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<script>
import { computed, defineComponent, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { ALLOWED_DOMAINS, ALLOWED_TIERS, ALLOWED_TYPES } from "src/constants/fourthought.js";
import { typeColor } from "src/utils/type-color.js";
import ThoughtSliders from "components/ThoughtSliders.vue";
import ThoughtStrip from "components/ThoughtStrip.vue";
import ICONS from "src/icons.js";

const capitalize = (word) => word[0].toUpperCase() + word.slice(1);

/**
 * Rhizome's Confirm stake: Iris's labels for the thought beside the
 * speaker's own, each set editable and keeping its edits when the other is
 * shown. Opens on Iris's, with her reason for the type. Commit emits the
 * labels shown; `allowsTier` greys out tiers a reply may not use.
 */
export default defineComponent({
  name: "ReviewDialog",
  components: { ThoughtSliders, ThoughtStrip },
  props: {
    modelValue: { type: Boolean, default: false },
    thought: { type: String, default: "" },
    mine: { type: Object, required: true },
    iris: { type: Object, required: true },
    reason: { type: String, default: "" },
    irisName: { type: String, default: "Iris" },
    allowsTier: { type: Function, default: () => true },
  },
  emits: ["update:modelValue", "commit"],
  setup(props) {
    const { t } = useI18n();
    const side = ref("iris");
    const sets = ref({ mine: { ...props.mine }, iris: { ...props.iris } });
    watch(
      () => [props.mine, props.iris],
      () => {
        sets.value = { mine: { ...props.mine }, iris: { ...props.iris } };
        side.value = "iris";
      }
    );
    const current = computed(() => sets.value[side.value]);
    const edit = (patch) => {
      sets.value[side.value] = { ...current.value, ...patch };
    };
    const colors = computed(() => typeColor(current.value.type));

    const typeOptions = computed(() =>
      ALLOWED_TYPES.map((value) => ({ value, label: t(capitalize(value)), icon: ICONS[value] }))
    );
    const domainOptions = computed(() => ALLOWED_DOMAINS.map((value) => ({ value, label: t(capitalize(value)) })));
    const tierOptions = computed(() =>
      ALLOWED_TIERS.map((value) => ({ value, label: t(capitalize(value)), disable: !props.allowsTier(value) }))
    );

    return { t, icons: ICONS, side, current, edit, colors, typeOptions, domainOptions, tierOptions };
  },
});
</script>
