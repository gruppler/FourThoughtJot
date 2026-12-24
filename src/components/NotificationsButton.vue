<template>
  <q-btn
    data-test="notifications"
    flat
    round
    :icon="notifications.unread ? icons.notificationsUnread : icons.notifications"
    :aria-label="buttonLabel"
  >
    <q-badge v-if="notifications.unread" data-test="unread" color="negative" floating rounded>
      {{ notifications.unread }}
    </q-badge>
    <q-tooltip>{{ buttonLabel }}</q-tooltip>
    <q-menu anchor="bottom right" self="top right" class="notifications-menu" @show="shown">
      <q-list data-test="notifications-list" separator style="width: min(380px, 92vw)">
        <q-item-label header>{{ t("Notifications") }}</q-item-label>
        <div v-if="!notifications.visible.length" data-test="notifications-empty" class="notifications-menu__empty column items-center text-center">
          <q-icon :name="icons.notificationsNone" size="40px" class="notifications-menu__empty-icon" />
          <div class="text-body2 text-weight-medium">{{ t("No notifications yet.") }}</div>
          <div class="text-caption notifications-menu__hint">{{ t("Replies, mentions, and feedback requests will show up here.") }}</div>
        </div>
        <q-item
          v-for="item in notifications.visible"
          :key="item.id"
          v-close-popup
          clickable
          data-test="notification"
          :class="{ 'notifications-menu__unread': item.status === 'unread' }"
          @click="open(item)"
        >
          <q-item-section>
            <q-item-label class="text-weight-medium">{{ title(item) }}</q-item-label>
            <q-item-label caption>{{ subtitle(item) }}</q-item-label>
            <q-item-label v-if="item.note" caption class="jot-selectable">{{ item.note }}</q-item-label>
            <div v-if="decidable(item)" class="row no-wrap q-mt-xs notifications-menu__decide">
              <q-btn
                data-test="notification-approve"
                unelevated
                dense
                no-caps
                color="primary"
                text-color="on-primary"
                class="q-px-sm"
                :label="t('Approve')"
                :loading="deciding === `${item.id}:approve`"
                :disable="Boolean(deciding)"
                @click.stop="decide(item, true)"
              />
              <q-btn
                data-test="notification-reject"
                flat
                dense
                no-caps
                class="q-px-sm"
                :label="t('Reject')"
                :loading="deciding === `${item.id}:reject`"
                :disable="Boolean(deciding)"
                @click.stop="decide(item, false)"
              />
            </div>
            <q-item-label v-if="decideFailed[item.id]" data-test="notification-decide-error" caption class="text-negative">
              {{ decideFailed[item.id] }}
            </q-item-label>
            <div
              v-if="(item.event === 'request' || item.event === 'mention') && preview(item) !== false"
              data-test="notification-preview"
              class="notifications-menu__preview row no-wrap items-start q-mt-xs"
              :style="preview(item) && TYPE_HEX[preview(item).type] ? { borderLeftColor: TYPE_HEX[preview(item).type] } : {}"
            >
              <template v-if="preview(item)">
                <q-avatar
                  size="22px"
                  font-size="14px"
                  :color="typeColor(preview(item).type).color"
                  :text-color="typeColor(preview(item).type).textColor"
                  :icon="icons[preview(item).type] || icons.category"
                />
                <div class="col q-ml-sm" style="min-width: 0">
                  <div class="text-caption text-weight-medium ellipsis">{{ speakerOf(preview(item)) }}</div>
                  <div class="notifications-menu__thought text-body2">{{ plain(preview(item).thought) }}</div>
                </div>
              </template>
              <q-skeleton v-else type="text" class="col" />
            </div>
          </q-item-section>
          <q-item-section side top>
            <q-btn
              data-test="notification-dismiss"
              flat
              round
              dense
              size="sm"
              :icon="icons.close"
              :aria-label="t('Dismiss')"
              @click.stop="notifications.setStatus(item, 'dismissed')"
            >
              <q-tooltip>{{ t("Dismiss") }}</q-tooltip>
            </q-btn>
          </q-item-section>
        </q-item>

        <template v-if="notifications.outgoing.length">
          <q-item-label header>{{ t("Sent requests") }}</q-item-label>
          <q-item
            v-for="item in notifications.outgoing"
            :key="item.id"
            v-close-popup
            clickable
            data-test="sent-request"
            @click="open(item)"
          >
            <q-item-section>
              <q-item-label class="text-weight-medium">
                {{ t("sentRequestTitle", { what: t(requestedLabel(item)), who: (item.recipients || []).map(speakerName).join(", ") }) }}
              </q-item-label>
              <q-item-label caption>{{ date(item) }} · {{ t(item.status) }}</q-item-label>
              <q-item-label v-if="item.error" caption class="text-negative jot-selectable">
                {{ t("Waiting to deliver: {error}", { error: item.error }) }}
              </q-item-label>
              <q-item-label caption class="jot-selectable">
                {{ (item.thought_preview && plain(item.thought_preview)) || t("Thought preview unavailable. Open the thought to view it.") }}
              </q-item-label>
            </q-item-section>
            <q-item-section side top>
              <q-btn
                data-test="sent-clear"
                flat
                round
                dense
                size="sm"
                :icon="icons.close"
                :aria-label="t('Clear')"
                @click.stop="notifications.setStatus(item, 'cleared')"
              >
                <q-tooltip>{{ t("Clear") }}</q-tooltip>
              </q-btn>
            </q-item-section>
          </q-item>
        </template>
      </q-list>
    </q-menu>
  </q-btn>
</template>

<script>
import { computed, defineComponent, onBeforeUnmount, onMounted, ref } from "vue";
import { useRhizome } from "src/services/rhizome/index.js";
import { useI18n } from "vue-i18n";
import { useRouter } from "vue-router";
import { previewKey, useNotificationsStore } from "stores/notifications";
import { TYPE_HEX, typeColor } from "src/utils/type-color.js";
import { useFeedStore } from "stores/feed";
import { ADMIN_EVENTS, notificationRoute, requestedLabel } from "src/utils/notification.js";
import { speakerName } from "src/utils/speaker-name.js";
import { mentionText } from "src/utils/mentions.js";
import { useMentionNames } from "src/composables/mention-names.js";
import ICONS from "src/icons.js";

/**
 * The header's notifications: an unread count on the button, and a menu of
 * feedback requests, replies and votes for this speaker, then the requests
 * they sent, as in Rhizome. Opening one marks it (a reply or vote dismissed,
 * a request read) and opens its thought; a sent request can be cleared.
 */
export default defineComponent({
  name: "NotificationsButton",
  setup() {
    const { t, locale } = useI18n();
    const nameOf = useMentionNames();
    const plain = (text) => mentionText(text, nameOf);
    const router = useRouter();
    const notifications = useNotificationsStore();
    const feed = useFeedStore();

    const buttonLabel = computed(() =>
      notifications.unread ? t("unreadNotifications", notifications.unread) : t("Notifications")
    );
    const name = (item) => speakerName(item.sender?.name) || t("Someone");
    const title = (item) => {
      if (item.event === "reply") return t("{name} replied to your thought", { name: name(item) });
      if (item.event === "vote") return t("{name} voted on your thought", { name: name(item) });
      if (item.event === "mention") return t("{name} mentioned you", { name: name(item) });
      if (item.event === "connection") return t("{name} asks to connect", { name: item.sender?.name || t("A Rhizome node") });
      if (item.event === "listeners") return t("Live feed pages were turned away");
      return t("{name} requested {what}", { name: name(item), what: t(requestedLabel(item)) });
    };
    const date = (item) =>
      item.created_at ? new Date(item.created_at * 1000).toLocaleString(locale.value) : "";
    const subtitle = (item) =>
      ADMIN_EVENTS.has(item.event) ? `${t("For administrators")} · ${date(item)}` : `${t("For {who}", { who: speakerName(item.recipient_name) || t("you") })} · ${date(item)}`;

    // A node asking to connect is decided here or on the admin page.
    const decidable = (item) => item.event === "connection" && item.sender?.node_id && ["unread", "read"].includes(item.status);
    const deciding = ref(null);
    // Why a decision failed, by item; a decided request completes and leaves the menu.
    const decideFailed = ref({});
    async function decide(item, approve) {
      deciding.value = `${item.id}:${approve ? "approve" : "reject"}`;
      decideFailed.value = { ...decideFailed.value, [item.id]: "" };
      try {
        await useRhizome().decidePairRequest(item.sender.node_id, approve);
      } catch (err) {
        decideFailed.value = { ...decideFailed.value, [item.id]: err?.message || t("Could not decide the request") };
      } finally {
        deciding.value = null;
        notifications.refresh();
      }
    }

    const preview = (item) => notifications.previews[previewKey(item)];
    const speakerOf = (entry) => speakerName(entry.username || entry.local_username || entry.speaker_id);
    // Each request shows the thought it asks about, read once per session.
    async function shown() {
      notifications.refresh();
      if (!feed.peers.length) await feed.loadPeers();
      const peers = feed.peers.map((peer) => peer.node_id);
      for (const item of notifications.visible) {
        if (item.event === "request" || item.event === "mention") notifications.loadPreview(item, peers);
      }
    }

    async function open(item) {
      if (!feed.peers.length) await feed.loadPeers();
      const to = notificationRoute(item, feed.peers.map((peer) => peer.node_id));
      if (item.direction === "in") notifications.setStatus(item, notifications.openStatus(item));
      if (to) router.push(to);
    }

    onMounted(() => notifications.start());
    onBeforeUnmount(() => notifications.stop());

    return { t, plain, icons: ICONS, notifications, buttonLabel, title, subtitle, date, open, shown, preview, speakerOf, speakerName, typeColor, TYPE_HEX, requestedLabel, decidable, deciding, decideFailed, decide };
  },
});
</script>

<style scoped>
.notifications-menu__empty {
  gap: 4px;
  padding: 20px 24px 24px;
}
.notifications-menu__hint {
  opacity: 0.7;
}
.notifications-menu__empty-icon {
  opacity: 0.45;
  margin-bottom: 4px;
}
.notifications-menu__preview {
  padding: 6px 8px;
  border-left: 3px solid rgba(127, 127, 127, 0.4);
  border-radius: 4px;
  background: rgba(127, 127, 127, 0.08); /* translucent-ok: on the notifications menu */
}
.notifications-menu__thought {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.notifications-menu__decide {
  gap: 6px;
}
.notifications-menu__unread {
  background: rgba(var(--jot-primary-rgb, 25, 118, 210), 0.08); /* translucent-ok: on the notifications menu */
}
</style>
