<template>
  <q-card style="width: 380px" square>
    <q-btn-toggle
      class="no-border-radius"
      v-model="buffer.type"
      :options="typeOptions"
      :toggle-color="typeBG"
      :toggle-text-color="typeFG"
      @click="thoughtInput && thoughtInput.focus()"
      no-caps
      spread
      stack
    />

    <q-input
      ref="thoughtInput"
      v-model="buffer.thought"
      :placeholder="$t('Speak the truth...')"
      :hint="$t('Write one concise, independently evaluable thought.')"
      :color="typeBG || 'primary'"
      item-aligned
      autogrow
    />

    <q-item>
      <q-item-section>
        <q-item-label>{{ $t("Verity") }}</q-item-label>
        <q-slider
          v-model="buffer.verity"
          @click.right.prevent="buffer.verity = 0.5"
          :min="0"
          :max="1"
          :step="0.01"
          snap
          label
          label-always
          switch-label-side
          :label-value="verityLabel"
          :color="typeBG || 'primary'"
          :label-text-color="typeFG || ''"
          :disable="buffer.type === 'question'"
          :marker-labels="{ 0: $t('False'), 1: $t('True') }"
        />
      </q-item-section>
    </q-item>

    <q-item>
      <q-item-section>
        <q-item-label>{{ $t("Valence") }}</q-item-label>
        <q-slider
          v-model="buffer.valence"
          @click.right.prevent="buffer.valence = 0"
          :min="-1"
          :step="0.01"
          :max="1"
          centered
          snap
          label
          label-always
          switch-label-side
          :label-value="valenceLabel"
          :color="typeBG || 'primary'"
          :label-text-color="typeFG || ''"
          :marker-labels="{ '-1': $t('Harmful'), 1: $t('Aligned') }"
        />
      </q-item-section>
    </q-item>

    <q-separator />

    <q-card-actions class="row no-wrap items-center q-gutter-xs">
      <q-select
        v-model="buffer.domain"
        :label="$t('Category')"
        :options="domainOptions"
        :color="typeBG || 'primary'"
        map-options
        emit-value
        filled
        dense
        class="col"
        style="min-width: 0"
      />

      <q-select
        v-model="tier"
        :label="$t('Tier')"
        :options="tierOptions"
        :color="typeBG || 'primary'"
        map-options
        emit-value
        filled
        dense
        class="col"
        style="min-width: 0"
      >
        <template v-slot:option="scope">
          <q-item v-bind="scope.itemProps" v-on="scope.itemEvents">
            <q-item-section avatar>
              <q-icon :name="scope.opt.icon" />
            </q-item-section>
            <q-item-section>
              <q-item-label>{{ scope.opt.label }}</q-item-label>
            </q-item-section>
          </q-item>
        </template>
      </q-select>

      <q-select
        v-model="server"
        :label="$t('Node')"
        :options="nodeOptions"
        :color="typeBG || 'primary'"
        map-options
        emit-value
        filled
        dense
        class="col"
        style="min-width: 0"
        :disable="tier === 'private'"
      />
    </q-card-actions>

    <q-card-actions>
      <q-space />
      <q-btn @click="reset" :label="$t('Reset')" :color="typeBG || 'primary'" flat />
      <q-btn
        @click="stake"
        :label="$t('Stake')"
        :color="typeBG || 'primary'"
        :text-color="isValid ? typeFG || 'primary' : ''"
        :loading="isStaking"
        :disable="!isValid"
        :flat="!isValid"
      />
    </q-card-actions>

    <q-banner v-if="stakeError" class="bg-negative text-white q-mt-sm">{{ stakeError }}</q-banner>
    <q-banner v-if="stakeSuccess" class="bg-positive text-white q-mt-sm">{{ stakeSuccess }}</q-banner>
  </q-card>
</template>

<script>
import { computed, ref, watch, onMounted } from "vue";
import { useMainStore } from "stores/main";
import { useI18n } from "vue-i18n";
import { isEqual } from "lodash";
import { useQuasar } from "quasar";
import { ALLOWED_DOMAINS } from "src/constants/fourthought";

export default {
  name: "PagePopup",
  setup() {
    const store = useMainStore();
    const $q = useQuasar();
    const { t, locale, messages } = useI18n({ useScope: "global" });

    const defaultBuffer = Object.freeze({
      type: null,
      thought: "",
      verity: 0.5,
      valence: 0,
      domain: "general",
    });

    const buffer = ref({ ...(store.draft || defaultBuffer) });

    onMounted(async () => {
      try {
        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
          chrome.storage.local.get('jot-selection', (res) => {
            const sel = res && res['jot-selection']
            if (sel && typeof sel === 'string' && sel.trim()) {
              buffer.value.thought = sel.trim()
              chrome.storage.local.remove('jot-selection')
            }
          })
        }
      } catch {}
    })

    watch(
      buffer,
      (draft) => {
        if (isEqual(draft, defaultBuffer)) draft = null;
        store.saveDraft(draft);
      },
      { deep: true }
    );

    const thoughtInput = ref(null);

    // Resolve i18n messages with fallback — navigator.language may be "en"
    // but messages are keyed as "en-US", so direct lookup can throw.
    const currentMessages = computed(() =>
      messages.value[locale.value] || messages.value["en-US"] || {}
    );

    // SRPQ order per Rhizome UI
    const types = {
      statement: { value: "statement", label: t("Statement"), icon: "statement", bg: "statement", fg: "grey-10" },
      reflection: { value: "reflection", label: t("Reflection"), icon: "reflection", bg: "reflection", fg: "grey-1" },
      prediction: { value: "prediction", label: t("Prediction"), icon: "prediction", bg: "prediction", fg: "grey-1" },
      question: { value: "question", label: t("Question"), icon: "question", bg: "question", fg: "grey-10" },
    };
    const typeOptions = Object.values(types);
    const typeBG = computed(() => (buffer.value.type ? types[buffer.value.type].bg : ""));
    const typeFG = computed(() => (buffer.value.type ? types[buffer.value.type].fg : ""));

    const verityLabel = computed(() => {
      return Math.round(buffer.value.verity * 100) + "%";
    });

    const valenceLabel = computed(() => {
      const v = buffer.value.valence;
      return v >= 0 ? `+${v.toFixed(2)}` : v.toFixed(2);
    });

    const domainOptions = ALLOWED_DOMAINS.map((d) => ({
      value: d === "cognicism" ? "general" : d,
      label: t(d === "cognicism" ? "General" : d.charAt(0).toUpperCase() + d.slice(1)),
    }));

    const tier = ref(store.tier);
    watch(tier, (val) => store.selectTier(val));

    const server = ref(
      store.servers.find((s) => s.id === store.server) ? store.server : null
    );
    watch(server, (id) => store.selectServer(id));

    const tierOptions = [
      { value: "global", label: t("Global"), icon: "global" },
      { value: "local", label: t("Local"), icon: "local" },
      { value: "private", label: t("Private"), icon: "private" },
    ];

    const nodeOptions = computed(() =>
      store.servers
        .filter((s) => s.name && s.address)
        .map((s) => ({
          value: s.id,
          label: s.name,
          disable: !s.connected,
        }))
    );

    const stakeError = ref("");
    const stakeSuccess = ref("");
    const reset = () => {
      buffer.value = { ...defaultBuffer };
      stakeError.value = "";
      stakeSuccess.value = "";
    };

    const isStaking = ref(false);
    const stake = async () => {
      stakeError.value = "";
      stakeSuccess.value = "";
      try {
        isStaking.value = true;
        const result = await store.stakeThought(buffer.value);
        if (store.tier === 'private') {
          stakeSuccess.value = t('Saved locally (private)');
        } else {
          stakeSuccess.value = t('Staked to Rhizome') + (result && result.id ? ` #${result.id}` : '');
          buffer.value = { ...defaultBuffer };
        }
        $q.notify({ type: 'positive', message: stakeSuccess.value });
      } catch (error) {
        const msg = error && error.message ? error.message : String(error);
        stakeError.value = msg;
        $q.notify({ type: 'negative', message: msg });
        console.error(error);
      } finally {
        isStaking.value = false;
      }
    };

    const isValid = computed(() => Boolean(buffer.value.type && buffer.value.thought.trim()));

    return {
      buffer,
      thoughtInput,
      types,
      typeOptions,
      typeBG,
      typeFG,
      verityLabel,
      valenceLabel,
      domainOptions,
      tier,
      tierOptions,
      server,
      nodeOptions,
      reset,
      stake,
      isStaking,
      isValid,
      stakeError,
      stakeSuccess,
    };
  },
};
</script>

<style lang="scss">
#q-app > .q-card {
  overflow: hidden;
}

.q-slider__marker-labels-container > div {
  font-size: 0.75rem;
}

.q-slider__marker-labels-container > div:first-child {
  left: 0 !important;
  transform: none !important;
}

.q-slider__marker-labels-container > div:last-child {
  right: 0 !important;
  left: auto !important;
  transform: none !important;
}
</style>
