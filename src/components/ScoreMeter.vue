<template>
  <span class="score-meter row items-center no-wrap" role="img" :aria-label="tip">
    <span class="score-meter__symbol" aria-hidden="true">{{ symbol }}</span>
    <span class="score-meter__track" aria-hidden="true">
      <span class="score-meter__fill" :class="`bg-${color}`" :style="{ width: fill }" />
    </span>
    <q-tooltip>{{ tip }}</q-tooltip>
  </span>
</template>

<script>
import { defineComponent } from "vue";

/**
 * A 46×5px meter filled to `fill` (a CSS width) in the Quasar colour
 * `color`, after a one-character `symbol`. `tip` names the value in a
 * tooltip and as the `aria-label`.
 */
export default defineComponent({
  name: "ScoreMeter",
  props: {
    symbol: { type: String, required: true },
    tip: { type: String, required: true },
    fill: { type: String, required: true },
    color: { type: String, required: true },
  },
});
</script>

<style scoped>
.score-meter {
  gap: 5px;
}
.score-meter__symbol {
  opacity: 0.62;
}
.score-meter__track {
  position: relative;
  display: inline-block;
  width: 46px;
  height: 5px;
  border-radius: 3px;
  background: rgba(127, 127, 127, 0.3);
  overflow: hidden;
}
.score-meter__fill {
  position: absolute;
  inset: 0 auto 0 0;
  border-radius: 3px;
}
</style>
