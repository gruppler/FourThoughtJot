<template>
  <q-slide-transition>
    <div v-if="open" :data-test="name" class="chat-panel column no-wrap" role="region" :aria-label="title" @keydown.esc.stop="$emit('close')">
      <div class="chat-panel__header row items-center no-wrap">
        <div class="col text-subtitle2 ellipsis">{{ title }}</div>
        <slot name="actions" />
        <q-btn :data-test="`${name}-close`" class="jot-square44" flat :icon="icons.close" :aria-label="t('Close')" @click="$emit('close')" />
      </div>
      <div class="chat-panel__body column no-wrap"><slot /></div>
    </div>
  </q-slide-transition>
</template>

<script>
import { defineComponent } from "vue";
import { useI18n } from "vue-i18n";
import ICONS from "src/icons.js";

/**
 * A panel above the chat's message box: a title, what can be done
 * (`actions`), and a close button over content that scrolls. Escape closes
 * it, too. `name` is its `data-test`.
 */
export default defineComponent({
  name: "ChatPanel",
  props: {
    open: { type: Boolean, default: false },
    name: { type: String, required: true },
    title: { type: String, required: true },
  },
  emits: ["close"],
  setup() {
    const { t } = useI18n();
    return { t, icons: ICONS };
  },
});
</script>

<style scoped>
/* It floats over the chat, so it brings its own surface. */
.chat-panel {
  max-height: 50vh;
  border-radius: 8px 8px 0 0;
  background: var(--jot-surface);
}
.chat-panel__header {
  flex: none;
  gap: 8px;
  padding: 4px 4px 4px 16px;
}
.chat-panel__body {
  gap: 6px;
  min-height: 0;
  overflow-y: auto;
  padding: 0 16px 12px;
}
</style>
