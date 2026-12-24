<template>
  <router-link class="trend-tile" data-test="trend" :data-tag="trend.tag" :to="`/health/trends/${encodeURIComponent(trend.tag)}`">
    <span class="trend-tile__words">
      <span class="trend-tile__name">{{ nameOf(trend.tag) }}</span>
      <span v-if="trend.latest" class="trend-tile__value">{{ amount(trend.latest.value, trend.unit) }}</span>
      <span v-if="trend.latest" class="text-caption text-grey-7">{{ date(trend.latest.timestamp) }}</span>
    </span>
    <trend-chart v-if="series" small :series="series" :label="t('health.chartOf', { name: nameOf(trend.tag) })" />
  </router-link>
</template>

<script>
import { computed, defineComponent, onMounted } from "vue";
import { useHealthStore } from "../stores/health.js";
import { chartSeries } from "../chart.js";
import { nameOf, useWords } from "../words.js";
import TrendChart from "./TrendChart.vue";

/** One tracked thing: its latest reading, and its course once there are two. Opens its own page. */
export default defineComponent({
  name: "TrendTile",
  components: { TrendChart },
  props: {
    trend: { type: Object, required: true },
  },
  setup(props) {
    const health = useHealthStore();
    onMounted(() => { if (props.trend.count > 1) health.loadHistory(props.trend.tag); });
    const series = computed(() => {
      const history = health.histories[props.trend.tag]?.data;
      if (!history?.points.length) return null;
      const [first] = chartSeries(history.points, history.truncated);
      return first.points.length > 1 ? first : null;
    });
    return { ...useWords(), nameOf, series };
  },
});
</script>

<style scoped>
.trend-tile {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 76px;
  padding: 10px 14px;
  border: 1px solid rgba(127, 127, 127, 0.3);
  border-radius: 8px;
  background: var(--jot-surface);
  color: inherit;
  text-decoration: none;
}
.trend-tile:hover {
  background: var(--jot-surface-tint);
}
.trend-tile:focus-visible {
  outline: 2px solid var(--jot-primary-ink);
}
.trend-tile__words {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.trend-tile__name {
  overflow-wrap: anywhere;
}
.trend-tile__value {
  font-size: 1.1rem;
  font-weight: 600;
}
</style>
