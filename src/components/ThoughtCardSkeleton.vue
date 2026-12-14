<template>
  <q-card flat class="thought-card-skeleton" data-test="skeleton" aria-hidden="true">
    <div class="thought-card-skeleton__body">
      <div class="thought-card-skeleton__header row items-center no-wrap">
        <q-skeleton type="QAvatar" size="32px" />
        <q-skeleton type="text" width="90px" />
        <q-skeleton type="text" width="56px" />
        <q-space />
        <q-skeleton type="text" width="72px" />
      </div>
      <q-skeleton type="text" />
      <q-skeleton type="text" :width="width" />
    </div>
    <div class="thought-card-skeleton__footer row items-center no-wrap">
      <div class="thought-card-skeleton__meters row items-center no-wrap">
        <q-skeleton type="rect" class="thought-card-skeleton__meter" />
        <q-skeleton type="rect" class="thought-card-skeleton__meter" />
      </div>
      <q-skeleton v-for="n in 3" :key="n" type="circle" size="20px" />
    </div>
  </q-card>
</template>

<script>
import { defineComponent } from "vue";

/** A thought card's shape while thoughts load: badge, speaker, two lines, meters and actions. */
export default defineComponent({
  name: "ThoughtCardSkeleton",
  props: {
    // How far the second line of text runs, so a list of them is not uniform.
    width: { type: String, default: "60%" },
  },
});
</script>

<style lang="scss" scoped>
.thought-card-skeleton {
  border-radius: 8px;
  border-left: 4px solid rgba(127, 127, 127, 0.35);
  overflow: hidden;
}
.body--dark .thought-card-skeleton {
  background: $dark;
}
.thought-card-skeleton__body {
  padding: 14px 16px 8px;
}
.thought-card-skeleton__header {
  gap: 8px;
  margin-bottom: 8px;
}
.thought-card-skeleton__footer {
  gap: 16px;
  padding: 4px 16px 12px;
}
.thought-card-skeleton__meters {
  flex: 1 1 0;
  min-width: 0;
  gap: 12px;
}
.thought-card-skeleton__meter {
  flex: 1 1 0;
  height: 6px;
  border-radius: 3px;
}
</style>
