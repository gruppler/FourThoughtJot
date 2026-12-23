<template>
  <svg v-if="small" class="trend-chart" data-test="trend-chart" :width="width" :height="height" role="img" :aria-label="label">
    <path v-if="plot.line" :d="plot.line" class="trend-chart__line" />
    <template v-if="series.display === 'bars'">
      <rect v-for="(bar, i) in bars" :key="i" v-bind="bar" rx="1" class="trend-chart__mark" />
    </template>
    <circle v-for="(mark, i) in dots" :key="i" :cx="mark.x" :cy="mark.y" r="2.5" class="trend-chart__mark" />
  </svg>
  <div v-else ref="root" class="trend-chart__frame">
    <div data-test="chart-readout" class="trend-chart__readout" aria-live="polite">
      <strong>{{ amount(picked.value, unit) }}</strong> <span class="text-grey-7">{{ date(picked.time) }}</span>
    </div>
    <svg
      class="trend-chart"
      data-test="trend-chart"
      :width="total"
      :height="height + AXIS"
      role="img"
      tabindex="0"
      :aria-label="label"
      @pointermove="point"
      @pointerdown="point"
      @pointerleave="hovered = null"
      @keydown.left.prevent="step(-1)"
      @keydown.right.prevent="step(1)"
      @blur="hovered = null"
    >
      <g v-for="tick in plot.ticks" :key="tick.value">
        <line :x1="GUTTER" :x2="total" :y1="tick.y" :y2="tick.y" class="trend-chart__grid" />
        <text :x="GUTTER - 8" :y="tick.y" dy="0.32em" text-anchor="end" class="trend-chart__text">{{ number(tick.value) }}</text>
      </g>
      <g :transform="`translate(${GUTTER} 0)`">
        <line v-if="hovered !== null" :x1="picked.x" :x2="picked.x" y1="0" :y2="height" class="trend-chart__cross" />
        <path v-if="plot.line" :d="plot.line" class="trend-chart__line" />
        <template v-if="series.display === 'bars'">
          <rect v-for="(bar, i) in bars" :key="i" v-bind="bar" rx="2" class="trend-chart__mark" :class="{ 'trend-chart__mark--other': hovered !== null && i !== hovered }" />
        </template>
        <template v-if="series.display === 'intervals'">
          <line v-for="(mark, i) in spans" :key="i" :x1="mark.x1" :x2="mark.x2" :y1="mark.y" :y2="mark.y" class="trend-chart__line" />
        </template>
        <circle v-for="(mark, i) in dots" :key="i" :cx="mark.x" :cy="mark.y" :r="mark === picked && hovered !== null ? 6 : 4" class="trend-chart__mark" :class="{ 'trend-chart__dot': !plot.line }" />
      </g>
      <text :x="GUTTER" :y="height + AXIS - 4" class="trend-chart__text">{{ date(range[0]) }}</text>
      <text :x="total" :y="height + AXIS - 4" text-anchor="end" class="trend-chart__text">{{ date(range[1]) }}</text>
    </svg>
  </div>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { layout } from "../chart.js";
import { useWords } from "../words.js";

const GUTTER = 44;
const AXIS = 22;
const MAX_BAR = 24;

/**
 * One series of readings (`chartSeries`) drawn as its settings say: dots, a
 * line through them, bars, steps, or intervals. `small` is a sparkline;
 * otherwise it has axes, fills its column, and reads out the reading nearest
 * the pointer (or picked with the arrow keys), the latest when there is none.
 */
export default defineComponent({
  name: "TrendChart",
  props: {
    series: { type: Object, required: true },
    // The time shown, `[from, to]`; by default, from the first reading to the last.
    span: { type: Array, default: null },
    unit: { type: String, default: null },
    label: { type: String, required: true },
    small: { type: Boolean, default: false },
  },
  setup(props) {
    const { number, amount, date } = useWords();
    const root = ref(null);
    const total = ref(320);
    const hovered = ref(null);
    const width = computed(() => (props.small ? 120 : Math.max(total.value - GUTTER, 80)));
    const height = computed(() => (props.small ? 36 : 180));
    const range = computed(() => props.span ?? [props.series.points[0].time, props.series.points.at(-1).time]);
    const plot = computed(() => layout(props.series, range.value, { width: width.value, height: height.value, inset: props.small ? 4 : 10 }));
    const bars = computed(() => {
      const { marks, base } = plot.value;
      const gaps = marks.slice(1).map((m, i) => m.x - marks[i].x);
      // Two pixels apart, and never wider than the closest two allow.
      const wide = Math.max(1, Math.min(props.small ? 8 : MAX_BAR, ...gaps.map((gap) => gap - 2)));
      return marks.map((m) => ({ x: Math.min(Math.max(m.x - wide / 2, 0), width.value - wide), width: wide, y: Math.min(m.y, base), height: Math.max(Math.abs(base - m.y), 1) }));
    });
    const spans = computed(() => plot.value.marks.filter((m) => m.x1 !== undefined));
    const dots = computed(() => {
      const { display } = props.series;
      if (display === "bars") return [];
      const { marks } = plot.value;
      if (display === "intervals") return marks.filter((m) => m.x1 === undefined);
      // A line needs its ends marked, not each of many readings.
      return props.small && plot.value.line ? marks.slice(-1) : marks;
    });
    const picked = computed(() => plot.value.marks[hovered.value] ?? plot.value.marks.at(-1));
    watch(() => props.series, () => { hovered.value = null; });

    function point(event) {
      const x = event.clientX - event.currentTarget.getBoundingClientRect().left - GUTTER;
      const { marks } = plot.value;
      hovered.value = marks.reduce((best, m, i) => (Math.abs(m.x - x) < Math.abs(marks[best].x - x) ? i : best), 0);
    }
    function step(by) {
      const last = plot.value.marks.length - 1;
      hovered.value = Math.min(Math.max((hovered.value ?? last) + by, 0), last);
    }

    let observer = null;
    onMounted(() => {
      if (!root.value || typeof ResizeObserver === "undefined") return;
      observer = new ResizeObserver(([entry]) => { if (entry.contentRect.width) total.value = Math.floor(entry.contentRect.width); });
      observer.observe(root.value);
    });
    onBeforeUnmount(() => observer?.disconnect());

    return { GUTTER, AXIS, root, total, width, height, range, plot, bars, spans, dots, hovered, picked, point, step, number, amount, date };
  },
});
</script>

<style scoped>
.trend-chart {
  display: block;
  overflow: visible;
  /* A finger moves along the chart sideways; up and down still scrolls the page. */
  touch-action: pan-y;
}
.trend-chart:focus-visible {
  outline: 2px solid var(--jot-chart);
  outline-offset: 4px;
  border-radius: 4px;
}
.trend-chart__frame {
  width: 100%;
  overflow: hidden;
}
.trend-chart__readout {
  min-height: 28px;
}
.trend-chart__line {
  fill: none;
  stroke: var(--jot-chart);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.trend-chart__mark {
  fill: var(--jot-chart);
}
.trend-chart__mark--other {
  opacity: 0.55;
}
/* Keeps crowded dots apart. On a line it would cut the line into dashes. */
.trend-chart__dot {
  stroke: var(--jot-surface);
  stroke-width: 2;
}
.trend-chart__grid {
  stroke: var(--jot-surface-hover);
  stroke-width: 1;
}
.trend-chart__cross {
  stroke: #7f7f7f;
  stroke-width: 1;
}
.trend-chart__text {
  fill: currentColor;
  opacity: 0.7;
  font-size: 12px;
}
</style>
