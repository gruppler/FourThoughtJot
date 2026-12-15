<template>
  <q-card v-if="store.available" flat bordered data-test="notifications-card">
    <q-card-section class="jot-stack">
      <div class="text-subtitle1">{{ t("Notifications") }}</div>
      <div class="text-caption text-grey-7">{{ t("Tell me when someone…") }}</div>
      <div class="column">
        <q-toggle
          v-for="option in options"
          :key="option.key"
          :data-test="`notify-${option.key}`"
          :model-value="store.events[option.key]"
          :label="option.label"
          :disable="store.saving"
          @update:model-value="(value) => setEvent(option.key, value)"
        />
      </div>

      <template v-if="store.publicKey">
        <q-separator />
        <q-toggle
          data-test="notify-push"
          :model-value="store.push === 'on'"
          :label="t('Alerts on this device')"
          :disable="store.saving || store.push === 'unsupported' || store.push === 'blocked'"
          @update:model-value="setPush"
        />
        <div data-test="push-help" class="text-caption text-grey-7">{{ pushHelp }}</div>
        <q-toggle
          v-if="store.requestPush !== null"
          data-test="notify-request-push"
          :model-value="store.requestPush"
          :label="t('Alerts for feedback requests')"
          :disable="store.saving || store.push !== 'on'"
          @update:model-value="(value) => run(() => store.setRequestPush(value))"
        />
        <div v-if="store.requestPush !== null" data-test="request-push-help" class="text-caption text-grey-7">
          {{ t("Requests always reach your inbox; this only stops their alerts.") }}
        </div>
      </template>

      <div v-if="message" data-test="notifications-message" role="status" class="text-caption text-negative jot-selectable">
        {{ message }}
      </div>
    </q-card-section>
  </q-card>
</template>

<script>
import { computed, defineComponent, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { useNotificationSettingsStore } from "src/stores/notification-settings.js";

// An iPhone or iPad offers push only to a web app added to the Home Screen.
const appleWithoutHomeScreen = () =>
  /iPad|iPhone|iPod/.test(globalThis.navigator?.userAgent ?? "") && !globalThis.matchMedia?.("(display-mode: standalone)").matches;

/**
 * Which events reach the signed-in speaker's inbox on their node, and whether
 * this device shows them as push notifications while Jot is closed. Hidden
 * on a node without notification settings.
 */
export default defineComponent({
  name: "NotificationsCard",
  setup() {
    const { t } = useI18n();
    const store = useNotificationSettingsStore();
    const message = ref("");

    const options = computed(() => [
      { key: "replies", label: t("replies to my thoughts") },
      { key: "votes", label: t("votes on my thoughts") },
      { key: "mentions", label: t("mentions me in a thought") },
    ]);

    const pushHelp = computed(() => {
      if (store.push === "blocked") return t("Notifications are blocked for Jot in this browser's site settings.");
      if (store.push === "unsupported") return appleWithoutHomeScreen() ? t("On iPhone and iPad, add Jot to your Home Screen to get alerts.") : t("This browser can't show alerts from Jot.");
      return t("Shows these on this device even when Jot is closed.");
    });

    async function run(task) {
      message.value = "";
      try {
        await task();
      } catch (err) {
        message.value = t("Couldn't save: {error}", { error: err.message });
      }
    }
    const setEvent = (key, value) => run(() => store.set(key, value));
    async function setPush(on) {
      message.value = "";
      try {
        await store.setPush(on);
      } catch (err) {
        if (err?.reason === "dismissed") message.value = t("Notifications weren't allowed. Allow them for this site in the browser's site settings, then try again.");
        else if (err?.reason === "service" && globalThis.navigator?.brave)
          message.value = t("Brave has push turned off. Turn on “Use Google services for push messaging” in brave://settings/privacy, restart Brave, then try again.");
        else if (err?.reason === "service") message.value = t("This browser's push service refused: {error}. Some browsers, such as Chromium builds or Brave, have push turned off.", { error: err.message });
        else message.value = t("Couldn't save: {error}", { error: err.message });
      }
    }

    onMounted(() => run(() => store.load()));

    return { t, store, options, pushHelp, message, run, setEvent, setPush };
  },
});
</script>
