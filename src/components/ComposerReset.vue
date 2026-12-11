<template>
  <q-btn
    data-test="reset"
    class="jot-action"
    flat
    no-caps
    icon="reset"
    :label="t('Reset')"
    :disable="composer.staking"
    @click="reset"
  />
  <q-dialog v-model="confirming" data-test="reset-dialog">
    <q-card data-test="reset-confirm" class="composer-reset__card">
      <q-card-section class="text-body1">{{ t("Discard this draft?") }}</q-card-section>
      <q-card-actions align="right">
        <q-btn data-test="reset-cancel" flat no-caps :label="t('Cancel')" @click="confirming = false" />
        <q-btn
          data-test="reset-discard"
          flat
          no-caps
          color="negative"
          :label="t('Discard')"
          :disable="composer.staking"
          @click="discard"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>

<script>
import { computed, defineComponent, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useComposerStore } from "stores/composer";

/**
 * The composer's Reset button. It returns the composer to a fresh draft
 * (`composer.clear()`), asking first unless nothing would be lost: no
 * thought, references, reply target or multi rows, and verity and valence
 * at their defaults. Type, tier and domain do not count. Both Reset and
 * Discard are disabled while staking.
 */
export default defineComponent({
  name: "ComposerReset",
  setup() {
    const { t } = useI18n();
    const composer = useComposerStore();
    const confirming = ref(false);

    const blank = computed(() => {
      const { thought, references, reply_to, verity, valence } = composer.draft;
      return (
        !thought.trim() &&
        !references.length &&
        reply_to === null &&
        !composer.multi.length &&
        verity === 0.5 &&
        valence === 0
      );
    });

    function reset() {
      if (blank.value) composer.clear();
      else confirming.value = true;
    }

    function discard() {
      confirming.value = false;
      composer.clear();
    }

    return { t, composer, confirming, reset, discard };
  },
});
</script>

<style scoped>
.composer-reset__card {
  min-width: 260px;
}
</style>
