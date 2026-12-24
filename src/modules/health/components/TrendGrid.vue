<template>
  <div class="trend-grid">
    <trend-tile v-for="trend in trends" :key="trend.tag" :trend="trend" />
  </div>
</template>

<script>
import { defineComponent } from "vue";
import TrendTile from "./TrendTile.vue";

/** `trends` as tiles, as many to a row as fit. */
export default defineComponent({
  name: "TrendGrid",
  components: { TrendTile },
  props: { trends: { type: Array, required: true } },
});
</script>

<style scoped>
.trend-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(280px, 100%), 1fr));
  gap: 8px;
}
</style>
