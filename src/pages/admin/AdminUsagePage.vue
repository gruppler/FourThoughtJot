<template>
  <div class="jot-stack">
    <q-banner v-if="failed" data-test="admin-error" rounded class="bg-negative text-white">
      {{ failed }}
    </q-banner>

    <q-skeleton v-if="!loaded && !failed" type="rect" height="120px" />

    <div v-if="loaded && !usage && !failed" data-test="admin-usage-none" class="text-body2 text-grey-7">
      {{ t("This node keeps no usage record.") }}
    </div>

    <template v-if="usage">
      <q-card flat bordered>
        <q-card-section class="jot-stack">
          <div class="text-subtitle1">{{ t("Today") }}</div>
          <div data-test="admin-usage-today" class="text-body1">
            <template v-if="budget">{{ t("{today} of {budget}", { today: money(usage.today), budget: money(budget) }) }}</template>
            <template v-else>
              {{ money(usage.today) }}
              <span class="text-grey-7">· {{ t("No daily budget set") }}</span>
            </template>
          </div>
          <q-linear-progress
            v-if="budget"
            rounded
            size="10px"
            :value="Math.min(usage.today / budget, 1)"
            :color="usage.today / budget > NEARLY ? 'negative' : 'primary'"
            track-color="grey-4"
            :aria-label="t('Today')"
          />
        </q-card-section>
      </q-card>

      <div v-if="empty" data-test="admin-usage-empty" class="text-body2 text-grey-7">
        {{ t("No model calls yet") }}
      </div>

      <q-card v-if="!empty" flat bordered>
        <q-card-section class="jot-stack">
          <div class="text-subtitle1">{{ t("Last 30 days") }}</div>
          <div data-test="admin-usage-total" class="text-body1">
            {{ money(usage.total) }}
            <span class="text-grey-7">· {{ t("usageCalls", { n: count(usage.total_calls) }, usage.total_calls) }}</span>
          </div>
          <div v-if="days.length" class="admin-usage__days">
            <div
              v-for="day in days"
              :key="day.date"
              data-test="admin-usage-day"
              class="admin-usage__day"
              role="img"
              :data-date="day.date"
              :aria-label="day.label"
              :style="{ height: day.height + '%' }"
            >
              <q-tooltip>{{ day.label }}</q-tooltip>
            </div>
          </div>
        </q-card-section>
      </q-card>

      <q-card v-if="!empty" flat bordered>
        <q-card-section class="jot-stack">
          <div class="text-subtitle1">{{ t("By module") }}</div>
          <q-markup-table flat dense>
            <thead>
              <tr>
                <th class="text-left">{{ t("Module") }}</th>
                <th class="text-right">{{ t("Calls") }}</th>
                <th class="text-right">{{ t("Cost") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in modules" :key="row.module" data-test="admin-usage-module">
                <td class="text-left">{{ row.module }}</td>
                <td class="text-right">{{ count(row.calls) }}</td>
                <td class="text-right">{{ money(row.cost) }}</td>
              </tr>
            </tbody>
          </q-markup-table>
        </q-card-section>
      </q-card>

      <q-card v-if="!empty && byModel.length" flat bordered>
        <q-card-section class="jot-stack">
          <div class="text-subtitle1">{{ t("By model") }}</div>
          <q-markup-table flat dense>
            <thead>
              <tr>
                <th class="text-left">{{ t("Model") }}</th>
                <th class="text-right">{{ t("Calls") }}</th>
                <th class="text-right">{{ t("Cost") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="row in byModel" :key="row.model" data-test="admin-usage-model">
                <td class="text-left">{{ row.model }}</td>
                <td class="text-right">{{ count(row.calls) }}</td>
                <td class="text-right">{{ money(row.cost) }}</td>
              </tr>
            </tbody>
          </q-markup-table>
        </q-card-section>
      </q-card>

      <q-card v-if="!empty && calls.length" flat bordered data-test="admin-usage-calls">
        <q-card-section class="jot-stack">
          <div class="text-subtitle1">{{ t("Recent calls") }}</div>
          <div class="text-caption text-grey-7">{{ t("recentCallsHelp", { n: calls.length }) }}</div>
          <q-markup-table flat dense class="admin-usage__calls">
            <thead>
              <tr>
                <th class="text-left">{{ t("Time") }}</th>
                <th class="text-left">{{ t("Module") }}</th>
                <th class="text-left">{{ t("Model") }}</th>
                <th class="text-right">{{ t("Tokens in") }}</th>
                <th class="text-right">{{ t("Tokens out") }}</th>
                <th class="text-right">{{ t("Cost") }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(call, i) in calls" :key="i" data-test="admin-usage-call">
                <td class="text-left">{{ call.when }}</td>
                <td class="text-left">{{ call.module }}</td>
                <td class="text-left">{{ call.model }}</td>
                <td class="text-right">{{ count(call.input_tokens) }}</td>
                <td class="text-right">{{ count(call.output_tokens) }}</td>
                <td class="text-right">{{ money(call.cost) }}</td>
              </tr>
            </tbody>
          </q-markup-table>
        </q-card-section>
      </q-card>
    </template>
  </div>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRhizome } from "src/services/rhizome/index.js";

/** A day this close to its budget is flagged. */
export const NEARLY = 0.9;
/** How many days back the node's total counts. */
export const WINDOW_DAYS = 30;

/** The local date `WINDOW_DAYS` before today as YYYY-MM-DD, the cutoff Rhizome's total uses. */
function cutoffDate() {
  const d = new Date();
  d.setDate(d.getDate() - WINDOW_DAYS);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * What the node's model use has cost, for administrators: today against the
 * daily budget, the last 30 days, which modules and models spent it, and the
 * node's last 50 calls. It reads when
 * opened and when the window gains focus, and does not poll: the figures
 * only move while someone is using the node.
 */
export default defineComponent({
  name: "AdminUsagePage",
  setup() {
    const { t, locale } = useI18n();

    // Rhizome's `/api/cost` answer; null on a node without it.
    const usage = ref(null);
    const failed = ref("");
    const loaded = ref(false);

    // Amounts are dollars. A price under a cent would round to "$0.00" and
    // read as no use at all, so it says so instead.
    const money = (amount) => {
      const value = Number(amount) || 0;
      const format = (n) => new Intl.NumberFormat(locale.value, { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(n);
      return value > 0 && value < 0.01 ? t("< {amount}", { amount: format(0.01) }) : format(value);
    };
    const count = (n) => new Intl.NumberFormat(locale.value).format(n ?? 0);
    const budget = computed(() => Number(usage.value?.budget) || 0);

    // Rhizome lists days newest first and only those with calls; the chart
    // reads left to right, so sort by date rather than trust that order.
    // Its daily list has no date cutoff (only a row limit), so a node used
    // now and then lists days from months back; the total beside the chart
    // covers 30 days, so the chart must too.
    const days = computed(() => {
      const cutoff = cutoffDate();
      const list = (usage.value?.daily_totals ?? []).filter((d) => d.date >= cutoff).sort((a, b) => a.date.localeCompare(b.date));
      const peak = Math.max(...list.map((d) => d.cost), 0);
      return list.map((d) => {
        const [y, m, day] = d.date.split("-").map(Number);
        const when = new Intl.DateTimeFormat(locale.value, { dateStyle: "medium" }).format(new Date(y, m - 1, day));
        return {
          date: d.date,
          // A day with any cost keeps a sliver, so it does not vanish.
          height: peak > 0 ? Math.max((d.cost / peak) * 100, 2) : 2,
          label: t("usageDay", { date: when, cost: money(d.cost), calls: t("usageCalls", { n: count(d.calls) }, d.calls) }),
        };
      });
    });
    const empty = computed(() => !days.value.length && !(usage.value?.by_module ?? []).length);
    const modules = computed(() => [...(usage.value?.by_module ?? [])].sort((a, b) => b.cost - a.cost));
    const byModel = computed(() => [...(usage.value?.by_model ?? [])].sort((a, b) => b.cost - a.cost));

    // Rhizome's last 50 calls, newest first. It stamps them in the node's
    // local time with no offset, which Date reads as this browser's local
    // time; the two match for a node in the same zone.
    const calls = computed(() => (usage.value?.recent ?? []).map((call) => {
      const at = new Date(String(call.timestamp ?? "").replace(/(\.\d{3})\d+/, "$1"));
      const when = Number.isNaN(at.getTime())
        ? String(call.timestamp ?? "")
        : new Intl.DateTimeFormat(locale.value, { dateStyle: "medium", timeStyle: "short" }).format(at);
      return { ...call, when };
    }));

    // A read that started before a newer one must not put back older figures.
    let seq = 0;
    async function load() {
      const mine = ++seq;
      try {
        const value = await useRhizome().costs();
        if (mine !== seq) return;
        usage.value = value;
        failed.value = "";
      } catch (err) {
        if (mine !== seq) return;
        // A node without the endpoint keeps no usage. Any other failure
        // keeps the figures on screen and says why they may be old.
        if (err?.status === 404) {
          usage.value = null;
          failed.value = "";
        } else {
          failed.value = err?.message || t("Usage could not be read.");
        }
      } finally {
        if (mine === seq) loaded.value = true;
      }
    }

    onMounted(() => {
      window.addEventListener("focus", load);
      load();
    });
    onBeforeUnmount(() => window.removeEventListener("focus", load));

    return { t, usage, failed, loaded, budget, days, modules, byModel, calls, empty, money, count, NEARLY };
  },
});
</script>

<style scoped>
.admin-usage__calls {
  max-height: 480px;
  overflow: auto;
}
.admin-usage__days {
  display: flex;
  align-items: flex-end;
  gap: 3px;
  height: 96px;
}
.admin-usage__day {
  flex: 1 1 0;
  min-width: 3px;
  border-radius: 2px 2px 0 0;
  background: var(--q-primary);
}
</style>
