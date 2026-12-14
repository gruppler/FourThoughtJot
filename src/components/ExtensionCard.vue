<template>
  <q-card v-if="release" flat bordered data-test="extension-card">
    <q-card-section class="jot-stack">
      <div class="text-subtitle1">{{ t("Browser extension") }}</div>
      <div class="text-body2">{{ t("extensionPitch") }}</div>

      <div v-if="!offer" data-test="extension-desktop" class="text-caption text-grey">
        {{ t("extensionDesktopOnly") }}
      </div>
      <template v-else>
        <q-btn
          data-test="extension-install"
          class="self-start"
          unelevated
          no-caps
          color="primary"
          text-color="on-primary"
          :icon="offer.store ? icons.open_external : icons.export"
          :label="offer.label"
          :href="offer.href"
          :target="offer.target"
          :download="offer.download"
          rel="noopener"
        />
        <ol v-if="offer.steps" data-test="extension-steps" class="extension-card__steps text-body2">
          <li v-for="(step, i) in offer.steps" :key="i">{{ step }}</li>
        </ol>
      </template>

      <div class="text-caption text-grey">
        {{ t("Version {version}", { version: release.version }) }}
        <template v-for="other in others" :key="other.browser">
          ·
          <a
            :data-test="`extension-other-${other.browser}`"
            class="text-grey"
            :href="other.href"
            :target="other.target"
            :download="other.download"
            rel="noopener"
          >{{ other.name }}</a>
        </template>
      </div>
    </q-card-section>
  </q-card>
</template>

<script>
import { computed, defineComponent, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import ICONS from "src/icons.js";

/** Where the release tooling (`yarn extension`) publishes the extension's files. */
export const EXTENSION_BASE = "/extension/";

/** `firefox`, `chrome` (any Chromium browser) or null, for desktop browsers only. */
export function browserFamily(nav = globalThis.navigator) {
  const ua = nav?.userAgent ?? "";
  if (/Android|iPhone|iPad|Mobi/i.test(ua)) return null;
  if (/Firefox\//.test(ua)) return "firefox";
  const brands = nav?.userAgentData?.brands?.map((b) => b.brand) ?? [];
  if (brands.includes("Chromium") || /Chrome\//.test(ua)) return "chrome";
  return null;
}

/**
 * How to get the extension for `browser` from the published `release`
 * (`extension.json`): its store listing, a signed Firefox add-on that
 * installs from the link, or else the package to load by hand, with steps.
 */
export function offerFor(browser, release, t) {
  const build = release?.[browser];
  if (!build) return null;
  const name = browser === "firefox" ? "Firefox" : "Chrome";
  const file = (path) => EXTENSION_BASE + path;
  if (build.store_url) {
    return { browser, name, store: true, label: t("Add to {browser}", { browser: name }), href: build.store_url, target: "_blank" };
  }
  if (browser === "firefox" && build.xpi) {
    return { browser, name, label: t("Add to {browser}", { browser: name }), href: file(build.xpi) };
  }
  if (!build.zip) return null;
  return {
    browser,
    name,
    label: t("Download for {browser}", { browser: name }),
    href: file(build.zip),
    download: build.zip,
    steps: browser === "firefox"
      ? [t("extensionStepFirefox1"), t("extensionStepFirefox2"), t("extensionStepFirefox3")]
      : [t("extensionStepChrome1"), t("extensionStepChrome2"), t("extensionStepChrome3")],
  };
}

/**
 * Offers the browser extension, as `yarn extension` last published it next to
 * the app. Hidden inside the extension itself, and where nothing is published.
 */
export default defineComponent({
  name: "ExtensionCard",
  setup() {
    const { t } = useI18n();
    const release = ref(null);
    const browser = browserFamily();

    onMounted(async () => {
      if (process.env.MODE === "bex") return;
      try {
        const response = await fetch(`${EXTENSION_BASE}extension.json`, { cache: "no-cache" });
        if (response.ok) release.value = await response.json();
      } catch {
        // Nothing published: the card stays hidden.
      }
    });

    const offer = computed(() => (browser ? offerFor(browser, release.value, t) : null));
    const others = computed(() =>
      ["chrome", "firefox"]
        .filter((other) => other !== browser)
        .map((other) => offerFor(other, release.value, t))
        .filter(Boolean)
    );

    return { t, icons: ICONS, release, offer, others };
  },
});
</script>

<style scoped>
.extension-card__steps {
  margin: 0;
  padding-left: 20px;
}
</style>
