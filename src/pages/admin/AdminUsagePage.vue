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
          <div class="text-subtitle1">{{ t("By feature") }}</div>
          <q-markup-table flat dense>
            <thead>
              <tr>
                <th class="text-left">{{ t("Feature") }}</th>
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
          <div class="admin-usage__calls">
            <q-table
              v-model:pagination="callsOrder"
              flat
              dense
              wrap-cells
              hide-pagination
              binary-state-sort
              row-key="key"
              :rows="calls"
              :columns="callColumns"
              :rows-per-page-options="[0]"
            >
              <template #body="props">
                <q-tr :props="props" data-test="admin-usage-call">
                  <q-td key="time" :props="props">
                    <span v-if="props.row.date" class="admin-usage__whole">{{ props.row.date }}</span>
                    {{ " " }}
                    <span class="admin-usage__whole">{{ props.row.time }}</span>
                    <q-tooltip v-if="props.row.fullTime">{{ props.row.fullTime }}</q-tooltip>
                  </q-td>
                  <q-td v-if="named" key="who" :props="props" data-test="admin-usage-who">{{ props.row.who || "—" }}</q-td>
                  <q-td key="module" :props="props">{{ props.row.module }}</q-td>
                  <q-td key="model" :props="props">
                    {{ props.row.model }}
                    <div class="admin-usage__under text-caption text-grey-7">{{ props.row.module }}</div>
                    <div v-if="props.row.who" class="admin-usage__under text-caption text-grey-7">{{ props.row.who }}</div>
                  </q-td>
                  <q-td key="in" :props="props">{{ count(props.row.input_tokens) }}</q-td>
                  <q-td key="out" :props="props">{{ count(props.row.output_tokens) }}</q-td>
                  <q-td key="cost" :props="props">{{ money(props.row.cost) }}</q-td>
                </q-tr>
              </template>
            </q-table>
          </div>
        </q-card-section>
      </q-card>
    </template>
  </div>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useRhizome } from "src/services/rhizome/index.js";
import { speakerName } from "src/utils/speaker-name.js";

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
 * daily budget, the last 30 days, which features and models spent it, and the
 * node's last 50 calls. A feature is what Rhizome calls a module: the part of
 * the node that made the call, such as the chat, not a thought's domain. It reads when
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

    // Rhizome's last 50 calls. It stamps them in the node's local time with
    // no offset, which Date reads as this browser's local time; the two match
    // for a node in the same zone. The table shows no more of the date than it
    // needs (none for today, no year for this one); the tooltip has it all.
    const calls = computed(() => {
      const now = new Date();
      const format = (at, options) => new Intl.DateTimeFormat(locale.value, options).format(at);
      return (usage.value?.recent ?? []).map((entry, key) => {
        const call = { ...entry, who: speakerName(entry.speaker_name) };
        const at = new Date(String(call.timestamp ?? "").replace(/(\.\d{3})\d+/, "$1"));
        if (Number.isNaN(at.getTime())) return { ...call, key, date: "", time: String(call.timestamp ?? ""), fullTime: "" };
        const today = at.toDateString() === now.toDateString();
        const thisYear = at.getFullYear() === now.getFullYear();
        return {
          ...call,
          key,
          date: today ? "" : format(at, { month: "short", day: "numeric", ...(thisYear ? {} : { year: "numeric" }) }),
          time: format(at, { hour: "numeric", minute: "2-digit" }),
          fullTime: format(at, { dateStyle: "full", timeStyle: "medium" }),
        };
      });
    });
    // Some nodes do not say who made a call, nor do some features.
    const named = computed(() => calls.value.some((call) => call.who));
    // Newest first until a header is pressed. ISO times sort as they are.
    // Time and the figures sort largest first on the first press.
    const callsOrder = ref({ sortBy: "time", descending: true, page: 1, rowsPerPage: 0 });
    const callColumns = computed(() => {
      const figure = { align: "right", sortable: true, sortOrder: "da" };
      const feature = "admin-usage__feature";
      return [
        { name: "time", label: t("Time"), field: "timestamp", align: "left", sortable: true, sortOrder: "da", classes: "admin-usage__time" },
        ...(named.value ? [{ name: "who", label: t("Who"), field: "who", align: "left", sortable: true, classes: feature, headerClasses: feature }] : []),
        { name: "module", label: t("Feature"), field: "module", align: "left", sortable: true, classes: feature, headerClasses: feature },
        { name: "model", label: t("Model"), field: "model", align: "left", sortable: true, classes: "admin-usage__model" },
        { name: "in", label: t("Tokens in"), field: "input_tokens", ...figure },
        { name: "out", label: t("Tokens out"), field: "output_tokens", ...figure },
        { name: "cost", label: t("Cost"), field: "cost", ...figure, classes: "admin-usage__cost" },
      ];
    });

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

    return { t, usage, failed, loaded, budget, days, modules, byModel, calls, named, callsOrder, callColumns, empty, money, count, NEARLY };
  },
});
</script>

<style scoped>
.admin-usage__calls {
  container-type: inline-size;
}
.admin-usage__calls :deep(.q-table__middle) {
  max-height: 480px;
}
.admin-usage__calls :deep(thead th) {
  position: sticky;
  top: 0;
  z-index: 1;
  background: var(--jot-surface);
  vertical-align: bottom;
}
.admin-usage__calls :deep(th),
.admin-usage__calls :deep(td) {
  padding-left: 6px;
  padding-right: 6px;
}
/* In line with the card's title, not indented as Quasar has it. */
.admin-usage__calls :deep(.q-table__middle .q-table tr > :first-child) {
  padding-left: 0;
}
.admin-usage__calls :deep(.q-table__middle .q-table tr > :last-child) {
  padding-right: 4px;
}
/* A long model name breaks anywhere rather than widen the table. */
.admin-usage__calls :deep(.admin-usage__model) {
  overflow-wrap: anywhere;
}
/* A cost never breaks: "<" on a line of its own reads as something else. */
.admin-usage__calls :deep(.admin-usage__time),
.admin-usage__calls :deep(.admin-usage__cost) {
  white-space: nowrap;
}
/* Dates and times stay whole too, except in the narrowest table. */
@container (min-width: 300px) {
  .admin-usage__calls :deep(.admin-usage__whole) {
    white-space: nowrap;
  }
}
/* Where the table is narrow, the feature and who used it go under the model, the time under
   its date, and only the sorted column keeps room for its arrow. */
.admin-usage__under {
  display: none;
}
@container (max-width: 480px) {
  .admin-usage__under {
    display: block;
  }
  .admin-usage__calls :deep(.admin-usage__feature),
  .admin-usage__calls :deep(th:not(.sorted) .q-table__sort-icon) {
    display: none;
  }
  .admin-usage__calls :deep(.admin-usage__time) {
    white-space: normal;
  }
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
