<template>
  <span class="score-meter row items-center no-wrap" role="img" :aria-label="tip">
    <q-icon class="score-meter__icon" :name="icon" size="16px" aria-hidden="true" />
    <span class="score-meter__track" :class="{ [`score-meter__track--striped text-${color}`]: striped }" aria-hidden="true">
      <span class="score-meter__fill" :class="`bg-${color}`" :style="{ width: fill }" />
      <span v-if="origin" data-test="origin" class="score-meter__origin" :style="{ left: origin }" />
      <span v-if="mark" data-test="mark" class="score-meter__mark" :style="{ left: mark }" />
    </span>
    <q-tooltip>{{ tip }}</q-tooltip>
  </span>
</template>

<script>
import { defineComponent } from "vue";

/**
 * A 6px-high meter, as wide as its container allows, filled to `fill` (a CSS width) in the Quasar colour
 * `color`, after the `icon` naming what it measures. `tip` names the value in a
 * tooltip and as the `aria-label`. `mark` (a CSS offset) adds a tick, such
 * as where the votes' average sits against the original fill. `origin` (a CSS
 * offset) adds a diamond, as the vote breakdown marks an original. `striped`
 * draws the whole track in diagonal stripes of `color`, like QLinearProgress's
 * `stripe`, for a score that does not apply, such as a question's verity.
 */
export default defineComponent({
  name: "ScoreMeter",
  props: {
    icon: { type: String, required: true },
    tip: { type: String, required: true },
    fill: { type: String, required: true },
    color: { type: String, required: true },
    mark: { type: String, default: "" },
    origin: { type: String, default: "" },
    striped: { type: Boolean, default: false },
  },
});
</script>

<style scoped>
.score-meter {
  isolation: isolate;
  flex: 1 1 0;
  min-width: 0;
  gap: 5px;
}
.score-meter__icon {
  opacity: 0.62;
}
.score-meter__track {
  position: relative;
  display: inline-block;
  flex: 1 1 0;
  min-width: 12px;
  height: 6px;
  border-radius: 3px;
  background: rgba(127, 127, 127, 0.3); /* translucent-ok: on a card or reference strip, both opaque */
}
.score-meter__track--striped {
  background: repeating-linear-gradient(
    -45deg,
    currentColor 0 3px,
    transparent 3px 6px
  );
  opacity: 0.55;
}
.score-meter__mark {
  position: absolute;
  top: -2px;
  bottom: -2px;
  width: 2px;
  margin-left: -1px;
  background: currentColor;
  z-index: 1;
}
.score-meter__origin {
  position: absolute;
  top: 50%;
  width: 8px;
  height: 8px;
  border: 2px solid currentColor;
  transform: translate(-50%, -50%) rotate(45deg);
  z-index: 1;
}
.score-meter__fill {
  position: absolute;
  inset: 0 auto 0 0;
  border-radius: 3px;
}
</style>
