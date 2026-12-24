<template>
  <q-page class="health-story q-pa-md jot-stack">
    <health-back />
    <h1 class="text-h5 q-ma-none">{{ t("health.story") }}</h1>
    <health-section :title="t('health.story')" :needs="['story']" />
    <q-skeleton v-if="!story && !health.sections.story?.error" type="rect" height="240px" />

    <div v-if="failed" data-test="story-error" class="health-story__note jot-selectable" role="alert">{{ failed }}</div>
    <q-card v-if="health.runs.specialist?.busy || runNews('specialist', health.runs.specialist)" flat bordered>
      <q-card-section><agent-run agent="specialist" here /></q-card-section>
    </q-card>

    <template v-if="story">
      <q-card v-if="story.draft" flat bordered data-test="draft">
        <q-card-section class="jot-stack">
          <h2 class="text-subtitle1 q-ma-none">{{ t("health.storyUpdate") }}</h2>
          <div v-if="story.draft.change_log">
            <div class="text-caption text-grey-7">{{ t("health.whatChanged") }}</div>
            <health-prose data-test="draft-changes" :text="story.draft.change_log" />
          </div>
          <q-separator />
          <div>
            <div class="text-caption text-grey-7">{{ t("health.fullText") }}</div>
            <health-prose data-test="draft-text" :text="story.draft.case_study ?? ''" />
          </div>
          <div class="row justify-end q-gutter-x-sm">
            <q-btn data-test="dismiss" class="jot-h44" flat no-caps :label="t('health.dismiss')" :disable="Boolean(acting)" @click="setDismissing(true)" />
            <q-btn data-test="approve" class="jot-action jot-h44" unelevated no-caps color="primary" text-color="on-primary" :label="t('health.approve')" :loading="acting === 'approve'" :disable="Boolean(acting)" @click="act('approve', story.draft.version)" />
          </div>
        </q-card-section>
      </q-card>

      <q-dialog :model-value="dismissing" data-test="dismiss-dialog" @update:model-value="setDismissing">
        <q-card>
          <q-card-section>{{ t("health.dismissConfirm") }}</q-card-section>
          <q-card-actions align="right">
            <q-btn class="jot-h44" v-close-popup flat no-caps :label="t('Cancel')" />
            <q-btn class="jot-h44" v-close-popup data-test="dismiss-confirm" flat no-caps color="negative" :label="t('health.dismiss')" @click="act('dismiss', story.draft?.version)" />
          </q-card-actions>
        </q-card>
      </q-dialog>

      <q-select
        v-if="versions.length > 1"
        data-test="version-menu"
        class="health-story__menu"
        outlined
        dense
        emit-value
        map-options
        :label="t('health.version')"
        :model-value="chosen"
        :options="versions"
        @update:model-value="choose"
      />

      <q-card v-if="shown?.case_study?.trim()" flat bordered data-test="story-text">
        <q-card-section class="jot-stack">
          <div v-if="chosen !== story.active_version" class="row items-center no-wrap q-gutter-x-sm">
            <div class="col text-grey-7">{{ t("health.earlier") }}</div>
            <q-btn data-test="restore" class="jot-h44" outline no-caps color="primary" :label="t('health.restore')" :loading="acting === 'restore'" :disable="Boolean(acting)" @click="act('restore', chosen)" />
          </div>
          <div v-else-if="story.draft" class="text-caption text-grey-7">{{ t("health.currentStory") }}</div>
          <health-prose :text="shown.case_study" />
        </q-card-section>
      </q-card>
      <div v-else-if="shown && !story.draft" data-test="no-story">{{ t(chosen === story.active_version ? "health.noStory" : "health.noStoryText") }}</div>

      <q-card v-if="health.canRun && !health.runs.specialist?.busy" flat bordered>
        <q-card-section class="jot-stack">
          <h2 class="text-subtitle1 q-ma-none">{{ written ? t("health.updateStory") : t("health.storySoFar") }}</h2>
          <div v-if="!written" class="text-grey-7">{{ t("health.nextStory") }}</div>
          <q-input v-model="notes" data-test="story-notes" autogrow outlined :label="t('health.background')" :hint="t('health.backgroundHint')" />
          <q-expansion-item v-if="written" dense-toggle data-test="how-much" :label="t('health.howMuch')">
            <q-option-group v-model="mode" type="radio" :options="MODES.map((value) => ({ value, label: t(`health.mode${value[0].toUpperCase()}${value.slice(1)}`) }))" />
          </q-expansion-item>
          <q-btn data-test="write-story" class="jot-action jot-h44 self-start" unelevated no-caps color="primary" text-color="on-primary" :label="t(written ? 'health.updateStory' : 'health.writeStory')" @click="write" />
        </q-card-section>
      </q-card>
    </template>
  </q-page>
</template>

<script>
import { computed, defineComponent, ref, watch } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useRouteDialog } from "src/composables/route-dialog.js";
import { useHealthApi } from "../api.js";
import AgentRun from "../components/AgentRun.vue";
import HealthBack from "../components/HealthBack.vue";
import HealthProse from "../components/HealthProse.vue";
import HealthSection from "../components/HealthSection.vue";
import { useHold } from "../hold.js";
import { useHealthPage } from "../nurse-conversation.js";
import { runNews } from "../run-news.js";
import { useWords } from "../words.js";

const MODES = ["conservative", "balanced", "overhaul"];

/**
 * The person's story, as the Specialist wrote it and they approved it. An
 * update waits here, what changed first, until they approve or dismiss it;
 * earlier versions can be read and restored.
 */
export default defineComponent({
  name: "StoryPage",
  components: { AgentRun, HealthBack, HealthProse, HealthSection },
  setup() {
    const { t, date } = useWords();
    const route = useRoute();
    const router = useRouter();
    const health = useHealthPage();
    const story = computed(() => health.data("story"));
    const written = computed(() => Boolean(story.value?.active?.case_study?.trim()));

    const versions = computed(() => (story.value?.versions ?? [])
      .filter((v) => v.approved && (v.created_at || v.version === story.value.active_version))
      .map((v) => {
        const at = date(v.created_at) || v.version;
        return { value: v.version, label: v.version === story.value.active_version ? t("health.current", { date: at }) : at };
      }));
    const chosen = computed(() => String(route.query.version ?? "") || story.value?.active_version || null);
    const choose = (version) => router.replace({ query: version === story.value.active_version ? {} : { version } });
    const older = ref(null);
    const failed = ref("");
    let turn = 0;
    watch([chosen, () => story.value?.active_version], async () => {
      const mine = ++turn;
      older.value = null;
      if (!story.value || chosen.value === story.value.active_version) return;
      try {
        const got = await useHealthApi().document(chosen.value);
        if (mine === turn) older.value = got;
      } catch (err) {
        if (mine === turn) failed.value = err.message;
      }
    }, { immediate: true });
    const shown = computed(() => (chosen.value === story.value?.active_version ? story.value?.active : older.value));

    const { open: dismissing, setOpen: setDismissing } = useRouteDialog("dismiss-story");
    // What is under way: 'approve', 'dismiss', or 'restore'.
    const acting = ref(null);
    async function act(action, version) {
      if (acting.value || !version) return;
      acting.value = action;
      failed.value = "";
      try {
        await health.reviewStory(action, version);
        if (action === "restore") await router.replace({ query: {} });
      } catch (err) {
        failed.value = err.status === 400 ? t("health.changedElsewhere") : err.message;
      } finally {
        acting.value = null;
      }
    }

    const notes = ref("");
    useHold(() => notes.value.trim());
    const mode = ref("balanced");
    async function write() {
      const said = notes.value.trim();
      await health.startRun("specialist", { mode: mode.value, ...(said ? { notes: said } : {}) });
      // Kept to try again when it failed.
      if (!health.runs.specialist?.error) notes.value = "";
    }

    return { t, MODES, health, runNews, story, written, versions, chosen, choose, shown, failed, dismissing, setDismissing, acting, act, notes, mode, write };
  },
});
</script>

<style scoped>
.health-story {
  max-width: var(--jot-column);
  margin: 0 auto;
}
.health-story__menu,
.health-story__note {
  border-radius: 8px;
  background: var(--jot-surface);
}
.health-story__note {
  padding: 10px 14px;
  border: 1px solid rgba(127, 127, 127, 0.3);
}
</style>
