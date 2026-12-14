<template>
  <q-dialog :model-value="modelValue" @update:model-value="(open) => $emit('update:modelValue', open)" @show="load">
    <q-card data-test="share" style="width: min(460px, 94vw)">
      <q-card-section class="row items-center no-wrap q-pb-sm">
        <div class="text-h6">{{ t("Share thought") }}</div>
        <q-space />
        <q-btn v-close-popup flat round dense :icon="icons.close" :aria-label="t('Close')" />
      </q-card-section>
      <q-card-section class="q-pt-none column q-gutter-sm">
        <div class="text-body2 ellipsis-2-lines text-grey-8">{{ plain(entry.thought) }}</div>
        <q-select
          v-model="choice"
          data-test="share-via"
          :options="options"
          :label="t('Open through')"
          :loading="loading"
          emit-value
          map-options
          outlined
          dense
        />
        <q-input
          ref="linkInput"
          data-test="share-link"
          :model-value="link || ''"
          :label="t('Link')"
          readonly
          outlined
          dense
          @focus="(event) => event.target.select()"
        />
        <div v-if="message" data-test="share-message" class="text-caption" :class="failed ? 'text-negative' : 'text-positive'" role="status">
          {{ message }}
        </div>
      </q-card-section>
      <q-card-actions align="right">
        <q-btn
          v-if="canShare"
          data-test="share-native"
          flat
          no-caps
          :icon="icons.share"
          :label="t('Share…')"
          :disable="!link"
          @click="shareNative"
        />
        <q-btn
          data-test="share-copy"
          unelevated
          no-caps
          color="primary"
          text-color="on-primary"
          :icon="icons.copy"
          :label="t('Copy link')"
          :disable="!link"
          @click="copy"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<script>
import { computed, defineComponent, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import icons from "src/icons.js";
import { useRhizome } from "src/services/rhizome/index.js";
import { useFeedStore } from "src/stores/feed.js";
import { jotLink, rhizomeLink, shareTarget } from "src/utils/share-link.js";
import { mentionText } from "src/utils/mentions.js";
import { useMentionNames } from "src/composables/mention-names.js";

/**
 * Copies or shares a link to `entry` for someone else: through this Jot when
 * it runs on the web, or through the browser app of this node or a peer that
 * advertises one, as Rhizome's Share does. Each choice that has no link says
 * why.
 */
export default defineComponent({
  name: "ShareDialog",
  props: {
    modelValue: { type: Boolean, default: false },
    entry: { type: Object, required: true },
  },
  emits: ["update:modelValue"],
  setup(props) {
    const { t } = useI18n();
    const feed = useFeedStore();
    const manifest = ref(null);
    const loading = ref(false);
    const choice = ref(null);
    const message = ref("");
    const failed = ref(false);
    const linkInput = ref(null);
    const nameOf = useMentionNames();
    const plain = (text) => mentionText(text, nameOf);
    // This Jot links only from the web; the extension's pages are its own.
    const jotOrigin = /^https?:$/.test(globalThis.location?.protocol) ? globalThis.location.origin : null;

    async function load() {
      loading.value = true;
      try {
        manifest.value = await useRhizome().manifest();
      } catch {
        manifest.value = null;
      } finally {
        loading.value = false;
      }
      if (!choice.value) choice.value = options.value.find((option) => links.value[option.value])?.value ?? options.value[0]?.value ?? null;
    }

    const target = computed(() => shareTarget(props.entry, manifest.value?.node_id));
    const nodes = computed(() => [
      ...(manifest.value ? [{ id: manifest.value.node_id, name: manifest.value.name, appUrl: manifest.value.app_url }] : []),
      ...feed.peers.map((peer) => ({ id: peer.node_id, name: peer.name || peer.node_id, appUrl: peer.manifest?.app_url })),
    ]);
    const links = computed(() => {
      const out = {};
      if (jotOrigin) out.jot = jotLink(jotOrigin, props.entry);
      for (const node of nodes.value) out[node.id] = rhizomeLink(node.appUrl, target.value);
      return out;
    });
    const options = computed(() => [
      ...(jotOrigin ? [{ value: "jot", label: t("This Jot") }] : []),
      ...nodes.value.map((node) => ({ value: node.id, label: node.name })),
    ]);
    const link = computed(() => (choice.value ? links.value[choice.value] : null));

    // Says why a choice has no link, and clears the last copy's message.
    watch(
      [choice, link, loading],
      () => {
        failed.value = Boolean(choice.value && !link.value && !loading.value);
        if (failed.value) {
          const node = nodes.value.find((n) => n.id === choice.value);
          message.value = target.value
            ? t("shareNoApp", { name: node?.name || t("This node") })
            : t("Reload the thought to get its share link.");
        } else message.value = "";
      },
      { immediate: true }
    );

    async function copy() {
      try {
        await navigator.clipboard.writeText(link.value);
        failed.value = false;
        message.value = t("Link copied.");
      } catch {
        linkInput.value?.select?.();
        failed.value = false;
        message.value = t("Copy the selected link.");
      }
    }

    const canShare = typeof globalThis.navigator?.share === "function";
    async function shareNative() {
      try {
        await navigator.share({ title: t("appTitle"), text: plain(props.entry.thought), url: link.value });
      } catch {}
    }

    return { t, icons, loading, choice, options, link, message, failed, linkInput, load, copy, canShare, shareNative, plain };
  },
});
</script>
