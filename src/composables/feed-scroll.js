import { nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { onBeforeRouteLeave, onBeforeRouteUpdate, useRouter } from "vue-router";
import { useFeedStore } from "stores/feed";
import { filtersFromQuery, queryFromFilters } from "src/utils/feed-query.js";
import { anchorOf, barBottom, scrollFor } from "src/utils/scroll-anchor.js";
import { isThreadPath, threadReturn } from "src/composables/thread-scroll.js";
import { storePlace, storedPlace } from "src/utils/places.js";

/** How many more pages a return may load to find the thought it left at the top. */
export const MAX_RESTORE_PAGES = 5;
/** Ids kept after the top one, to fall back on if it is gone. */
const FALLBACK_IDS = 4;

/** One list of filters, however its query is spelled (the compose dialog's keys are not filters). */
export const feedKey = (query) => JSON.stringify(queryFromFilters(filtersFromQuery(query ?? {})));

/**
 * The browser history entry shown: vue-router numbers each in its
 * `history.state.position`, which a reload keeps. Entries past the current
 * one are dropped by the next push, so no two live entries share a number.
 */
export const historyPosition = () => window.history.state?.position ?? 0;
/** A list of filters in one history entry. */
export const placeKey = (query, position = historyPosition()) => `${position}|${feedKey(query)}`;

const items = () => [...document.querySelectorAll("[data-entry-id]")];
const idOf = (el) => el.dataset.entryId;

/**
 * Keeps the reader's place in the feed by thought rather than by pixel, so
 * thoughts added above while they were away do not move them, and by
 * history entry: Back or Forward to an entry returns to where it was left,
 * while the feed opened anew starts at the top. Leaving a list of filters
 * (for a thread, another page or other filters) saves the thought at the
 * top of the view; coming back to that list in that entry scrolls it to the
 * same spot under the filter bar, loading up to `MAX_RESTORE_PAGES` more
 * pages if it was further down than the list now holds. A reader at the very
 * top is left at the top, where any new thoughts appear. Places outlast a
 * refresh of the tab (src/utils/places.js).
 *
 * `bar` is the sticky filter bar's element ref: what sits under it is
 * hidden, so it marks the top of the view. `feedPaths` are the routes that
 * show the feed. Call it after the page's own route watcher, so a list is
 * already loading when its place is looked for.
 */
export function useFeedScroll({ bar, route, feedPaths }) {
  const feed = useFeedStore();
  const restoring = ref(false);
  // The entry being left: by the time a guard runs for Back, the browser
  // already shows the entry it goes to.
  let shown = historyPosition();
  const stopTracking = useRouter().afterEach(() => {
    shown = historyPosition();
  });

  // The bottom edge of the bar once stuck: its sticky offset plus its height.
  const viewTop = () => barBottom(bar.value?.$el ?? bar.value);

  function save(query) {
    const key = placeKey(query, shown);
    const anchor = window.scrollY < 1 ? null : anchorOf(items(), viewTop(), idOf, FALLBACK_IDS);
    if (anchor) feed.anchors[key] = anchor;
    else delete feed.anchors[key];
    // Kept through a refresh, too.
    storePlace("feed", key, anchor);
  }

  const settled = () =>
    feed.loading
      ? new Promise((resolve) => {
          const stop = watch(
            () => feed.loading,
            (loading) => {
              if (loading) return;
              stop();
              resolve();
            }
          );
        })
      : Promise.resolve();

  let run = 0;
  async function restore(query) {
    const mine = ++run;
    const key = placeKey(query);
    const anchor = feed.anchors[key] ?? storedPlace("feed", key);
    if (!anchor) return;
    restoring.value = true;
    try {
      await settled();
      for (let page = 0; mine === run; page++) {
        await nextTick();
        const top = scrollFor(anchor, items(), viewTop(), idOf);
        if (top !== null) {
          window.scrollTo({ top, left: 0 });
          return;
        }
        if (!feed.nextCursor || feed.error || page >= MAX_RESTORE_PAGES) return;
        await feed.loadMore();
      }
    } finally {
      if (mine === run) restoring.value = false;
    }
  }

  onMounted(() => restore(route.query));
  // A reload, such as into a new version, keeps the place too.
  const onPageHide = () => save(route.query);
  window.addEventListener("pagehide", onPageHide);
  onBeforeRouteLeave((to, from) => {
    run++;
    save(from.query);
  });
  // Other filters on the same page: save this list's place before the move,
  // and once the page has asked for the other list, return to its place.
  onBeforeRouteUpdate((to, from) => {
    if (feedKey(to.query) !== feedKey(from.query)) save(from.query);
  });
  watch(
    () => feedKey(route.query),
    (key, old) => {
      if (feedPaths.includes(route.path) && key !== old) restore(route.query);
    }
  );
  onBeforeUnmount(() => {
    run++;
    stopTracking();
    window.removeEventListener("pagehide", onPageHide);
  });

  return { restoring, save, restore };
}

/**
 * The router's scroll for a move between two routes: none for a dialog
 * opening or closing in its hash, none within one list of
 * the feed (such as opening the compose dialog) or back to a list the feed
 * will put back in place itself; a thread returned to, at the thought it
 * was left at; otherwise the browser's saved position, or
 * the top.
 */
export function feedScrollBehavior(feedPaths) {
  return (to, from, savedPosition) => {
    // A dialog opening or closing (only the hash changes) leaves the page where it is.
    if (to.path === from.path && JSON.stringify(to.query) === JSON.stringify(from.query) && to.hash !== from.hash) return false
    // A page that puts the reader in place itself (the chat) is left to it.
    if (to.meta?.placesItself) return false;
    if (feedPaths.includes(to.path)) {
      if (feedPaths.includes(from.path) && feedKey(to.query) === feedKey(from.query)) return false;
      if (useFeedStore().anchors[placeKey(to.query)] || storedPlace("feed", placeKey(to.query))) return false;
    }
    // Back or Forward to a thread waits for it, then finds its place by thought.
    if (savedPosition && isThreadPath(to.path)) return threadReturn(to, savedPosition);
    return savedPosition ?? { left: 0, top: 0 };
  };
}
