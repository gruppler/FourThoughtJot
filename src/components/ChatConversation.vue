<template>
  <q-page
    class="chat-page column no-wrap"
    :class="{ 'chat-page--dropping': dropping }"
    :style-fn="fill"
    @dragover="dragOver"
    @dragleave="dropping = false"
    @drop="drop"
  >
    <div ref="headerEl" class="chat-page__header row items-center no-wrap q-px-md">
      <div class="col text-h6">{{ title }}</div>
      <!-- A setting, kept: it opens nothing, as the message box's tools do. -->
      <q-btn
        v-if="allowed && chat.thinks"
        data-test="chat-think"
        round
        flat
        :color="settings.thinkFirst ? 'primary' : undefined"
        :icon="icons.think"
        :aria-label="t('thinkFirst', { name: irisName })"
        :aria-pressed="String(settings.thinkFirst)"
        @click="settings.setThinkFirst(!settings.thinkFirst)"
      >
        <q-tooltip>{{ t(settings.thinkFirst ? "thinkFirstOn" : "thinkFirstOff", { name: irisName }) }}</q-tooltip>
      </q-btn>
      <q-btn
        v-if="allowed && chat.messages.length"
        data-test="clear"
        flat
        dense
        no-caps
        :icon="chat.keepsChats ? icons.new_chat : icons.clear_chat"
        :label="t('New conversation')"
        :disable="chat.running"
        @click="setConfirming(true)"
      />
    </div>

    <q-dialog :model-value="confirming" data-test="clear-dialog" @update:model-value="setConfirming">
      <q-card>
        <q-card-section class="text-h6">{{ t("New conversation") }}</q-card-section>
        <q-card-section class="q-pt-none">{{ t("chatClearConfirm") }}<template v-if="documents.documents.length"> {{ t("chatClearDocuments") }}</template></q-card-section>
        <q-card-actions align="right">
          <q-btn v-close-popup flat :label="t('Cancel')" />
          <q-btn v-close-popup data-test="clear-confirm" flat color="negative" :label="t('Clear')" @click="clear" />
        </q-card-actions>
      </q-card>
    </q-dialog>

    <div v-if="!allowed" data-test="not-allowed" class="q-pa-md text-grey">
      <slot name="not-allowed">{{ t("irisNotEnabled", { name: irisName }) }}</slot>
    </div>

    <template v-else>
      <div ref="scroller" class="chat-page__messages q-px-md" data-test="messages" aria-live="polite">
        <div v-if="chat.loading && !chat.loaded" class="row justify-center q-pa-lg">
          <q-spinner size="28px" color="primary" />
        </div>
        <div v-else-if="chat.loaded && !chat.messages.length && !chat.running" data-test="empty" class="chat-page__empty text-grey">
          <slot name="empty">{{ t("chatEmpty", { name: irisName }) }}</slot>
        </div>

        <div
          v-for="(message, index) in chat.messages"
          :key="index"
          class="chat-page__turn"
          :class="[`chat-page__turn--${message.role}`, { 'chat-page__turn--editing': editing === index }]"
          :data-message-index="index"
        >
        <div
          class="chat-page__message"
          :class="[`chat-page__message--${message.role}`, { 'chat-page__message--editing': editing === index }]"
          :data-test="`message-${message.role}`"
        >
          <div class="chat-page__who text-caption text-grey">{{ message.role === "user" ? t("You") : irisName }}</div>
          <q-expansion-item
            v-if="message.role === 'assistant' && message.thinking"
            data-test="message-thinking"
            dense
            dense-toggle
            class="chat-page__thinking text-caption"
            :icon="icons.think"
            :label="t('Thought first')"
          >
            <div class="chat-page__thinking-text jot-selectable text-grey">{{ message.thinking }}</div>
          </q-expansion-item>
          <div v-if="editing === index" data-test="message-edit" class="column q-gutter-y-xs">
            <q-input
              v-model="editDraft"
              data-test="message-edit-input"
              autogrow
              autofocus
              dense
              borderless
              class="chat-page__edit"
              :aria-label="t('Edit your message')"
              @keydown.enter.exact.prevent="saveEdit(index)"
              @keydown.esc="cancelEdit"
            />
            <chat-references v-model:references="editReferences" v-model:open="editFinding" />
            <div class="row items-center no-wrap q-gutter-x-xs">
              <q-btn
                v-if="features.references"
                data-test="message-edit-attach"
                flat
                round
                dense
                :color="editFinding ? 'primary' : undefined"
                :icon="icons.reference"
                :aria-label="t('referToThought', { name: irisName })"
                :aria-expanded="String(editFinding)"
                @click="editFinding = !editFinding"
              >
                <q-tooltip>{{ t("referToThought", { name: irisName }) }}</q-tooltip>
              </q-btn>
              <q-space />
              <q-btn data-test="message-edit-cancel" flat dense no-caps :label="t('Cancel')" @click="cancelEdit" />
              <q-btn data-test="message-edit-send" unelevated dense no-caps color="primary" text-color="on-primary" :label="t('Send')" :disable="!editDraft.trim()" @click="saveEdit(index)" />
            </div>
          </div>
          <!-- eslint-disable-next-line vue/no-v-html -- sanitised by safeMarkdown -->
          <div v-else-if="message.role === 'assistant'" class="chat-page__markdown jot-selectable" v-html="render(message.content)"
            @click="follow"
            @mouseover="peeking.over"
            @mouseout="peeking.out"
            @touchstart.passive="peeking.pressStart"
            @touchend="peeking.pressEnd"
            @touchmove.passive="peeking.pressCancel"
            @touchcancel="peeking.pressCancel"
            @contextmenu="peeking.menu"
          />
          <div v-else-if="threadPrompt(message.content)" data-test="thread-prompt" class="chat-page__text jot-selectable">
            {{ t("Integrate") }}
            <router-link :to="threadPrompt(message.content)">{{ t("this thread") }}</router-link>.
          </div>
          <template v-else-if="referencesOf(message.content).references.length">
            <chat-text v-if="referencesOf(message.content).text" :text="referencesOf(message.content).text" />
            <div data-test="message-references" class="chat-page__references column">
              <thought-reference
                v-for="reference in referencesOf(message.content).references"
                :id="reference.id"
                :key="reference.route"
                data-test="message-reference"
                :peer-id="reference.peer_id"
                :preview="{ type: reference.type, thought: reference.thought }"
                @open="openRoute(reference.route)"
              />
            </div>
          </template>
          <chat-text v-else :text="message.content" />
        </div>
          <div v-if="!chat.running && editing !== index" data-test="message-actions" class="chat-page__actions row items-center justify-end no-wrap">
            <template v-if="message.versions?.length > 1">
              <q-btn
                data-test="message-version-previous"
                flat
                round
                dense
                :size="touch ? 'md' : '12px'"
                :icon="icons.keyboard_arrow_left"
                :disable="versionOf(message) === 0"
                :aria-label="t('Earlier answer')"
                @click="chat.showVersion(index, versionOf(message) - 1)"
              />
              <span data-test="message-version" class="chat-page__version text-caption">
                {{ versionOf(message) + 1 }}/{{ message.versions.length }}
              </span>
              <q-btn
                data-test="message-version-next"
                flat
                round
                dense
                :size="touch ? 'md' : '12px'"
                :icon="icons.keyboard_arrow_right"
                :disable="versionOf(message) === message.versions.length - 1"
                :aria-label="t('Later answer')"
                @click="chat.showVersion(index, versionOf(message) + 1)"
              />
            </template>
            <q-btn
              v-if="message.role === 'assistant' && chat.messages[index - 1]?.role === 'user'"
              data-test="message-regenerate"
              flat
              round
              dense
              :size="touch ? 'md' : '12px'"
              :icon="icons.regenerate"
              :aria-label="t('Answer again')"
            >
              <q-tooltip>{{ t("Answer again") }}</q-tooltip>
              <q-menu data-test="regenerate-menu" anchor="bottom left" self="top left" @hide="regenerateHint = ''">
                <q-list dense style="min-width: 240px">
                  <q-item v-close-popup data-test="regenerate-again" clickable @click="regenerate(index)">
                    <q-item-section avatar><q-icon :name="icons.regenerate" /></q-item-section>
                    <q-item-section>{{ t("Try again") }}</q-item-section>
                  </q-item>
                  <template v-if="!threadPrompt(chat.messages[index - 1].content)">
                    <q-item
                      v-for="hint in REGENERATE_HINTS"
                      :key="hint.key"
                      v-close-popup
                      :data-test="`regenerate-${hint.key}`"
                      clickable
                      @click="regenerate(index, hint.ask)"
                    >
                      <q-item-section avatar><q-icon :name="hint.icon" /></q-item-section>
                      <q-item-section>{{ t(hint.label) }}</q-item-section>
                    </q-item>
                    <q-item>
                      <q-input
                        v-model="regenerateHint"
                        data-test="regenerate-hint"
                        dense
                        borderless
                        class="full-width"
                        :placeholder="t('Or ask for something else')"
                        @keydown.enter.prevent="regenerateHint.trim() && regenerate(index, regenerateHint)"
                      >
                        <template #append>
                          <q-btn
                            v-close-popup
                            data-test="regenerate-hint-send"
                            flat
                            round
                            dense
                            size="sm"
                            :icon="icons.send"
                            :disable="!regenerateHint.trim()"
                            :aria-label="t('Answer again')"
                            @click="regenerate(index, regenerateHint)"
                          />
                        </template>
                      </q-input>
                    </q-item>
                  </template>
                </q-list>
              </q-menu>
            </q-btn>
            <q-btn
              v-if="message.role === 'user' && !threadPrompt(message.content)"
              data-test="message-edit-start"
              flat
              round
              dense
              :size="touch ? 'md' : '12px'"
              :icon="icons.edit"
              :aria-label="t('Edit and send again')"
              @click="startEdit(index)"
            >
              <q-tooltip>{{ t("Edit and send again") }}</q-tooltip>
            </q-btn>
            <q-btn
              data-test="message-delete"
              flat
              round
              dense
              :size="touch ? 'md' : '12px'"
              :icon="icons.delete"
              :aria-label="message.role === 'user' ? t('Delete with its answer') : t('Delete')"
              @click="chat.remove(index)"
            >
              <q-tooltip>{{ message.role === "user" ? t("Delete with its answer") : t("Delete") }}</q-tooltip>
            </q-btn>
          </div>
        </div>

        <div
          v-if="peeking.peek.value"
          data-test="thought-peek"
          class="chat-page__peek"
          :style="peeking.peek.value.style"
          @mouseenter="peeking.stay"
          @mouseleave="peeking.leave"
        >
          <thought-reference
            :id="peeking.peek.value.id"
            :key="peeking.peek.value.route"
            :peer-id="peeking.peek.value.peer"
            passive
          />
        </div>

        <div v-if="chat.running" data-test="running" class="chat-page__message chat-page__message--assistant">
          <div class="chat-page__who text-caption text-grey">{{ irisName }}</div>
          <q-expansion-item
            v-if="chat.thinking"
            data-test="thinking"
            dense
            dense-toggle
            class="chat-page__thinking text-caption"
            :icon="icons.think"
            :label="chat.streaming ? t('Thought first') : t('Thinking')"
          >
            <div class="chat-page__thinking-text jot-selectable text-grey">{{ chat.thinking }}</div>
          </q-expansion-item>
          <!-- eslint-disable-next-line vue/no-v-html -- sanitised by safeMarkdown -->
          <div v-if="chat.streaming" data-test="streaming" class="chat-page__markdown chat-page__streaming jot-selectable" v-html="render(chat.streaming)" @click="follow" />
          <div v-else class="row items-center no-wrap q-gutter-sm">
            <q-spinner-dots size="24px" color="primary" />
            <span data-test="step" class="text-caption text-grey ellipsis">{{ currentStep }}</span>
          </div>
          <q-expansion-item
            v-if="chat.steps.length"
            data-test="steps"
            dense
            dense-toggle
            class="chat-page__steps text-caption"
            :label="t('stepCount', chat.steps.length)"
          >
            <ol class="q-my-xs">
              <li v-for="(item, i) in chat.steps" :key="i">
                {{ item.description || item.tool }}
                <div v-if="item.result" class="chat-page__result jot-selectable text-grey">{{ item.result }}</div>
              </li>
            </ol>
          </q-expansion-item>
        </div>

        <!-- Below the answer being written, as below the finished one: what it proposed. -->
        <div v-if="chat.proposals.length" data-test="proposals" class="chat-page__proposals column q-gutter-y-sm">
          <div class="row items-center no-wrap q-gutter-x-sm">
            <div class="col text-caption text-grey">{{ t("proposalsWaiting", { name: irisName, count: chat.proposals.length }, chat.proposals.length) }}</div>
            <!-- The node's review queue discards only all of its proposals at once. -->
            <q-btn
              v-if="!features.setAside && chat.proposals.some((p) => p.queued)"
              data-test="proposals-discard-all"
              flat
              dense
              no-caps
              :label="t('Discard all')"
              :disable="chat.running || chat.stakingAll"
              @click="chat.discardAll()"
            />
            <q-btn
              v-if="chat.proposals.length > 1"
              data-test="proposals-stake-all"
              class="jot-action"
              unelevated
              dense
              no-caps
              :label="t('Stake all')"
              :loading="chat.stakingAll"
              @click="chat.stakeAll()"
            />
          </div>
          <template v-for="{ proposal, depth } in chat.proposalTree" :key="proposal.id">
            <slot name="proposal" :proposal="proposal" :indent="indent(depth)">
              <stake-proposal :proposal="proposal" v-bind="indent(depth)" />
            </slot>
          </template>
        </div>

        <slot name="proposals-extra" />

        <div v-if="unanswered" data-test="unanswered" class="row items-center no-wrap q-gutter-sm text-caption text-grey">
          <span>{{ t("irisNotAnswered", { name: irisName }) }}</span>
          <q-btn data-test="retry" flat dense no-caps color="primary" :label="t('Retry')" @click="chat.retry()" />
        </div>

        <q-banner v-if="chat.error" data-test="error" rounded dense class="bg-negative text-white q-my-sm jot-selectable" role="alert">
          {{ errorText }}
        </q-banner>
      </div>

      <!-- Kept in view at the bottom while the page scrolls. -->
      <div class="chat-page__bottom">
        <!-- A deletion, or a discarded proposal, can be undone for a while; the toast floats above the bar, over the chat. -->
        <div class="chat-page__toast">
          <undo-toast
            data-test="message-deleted"
            :model-value="Boolean(chat.removed)"
            :offer="chat.removed"
            :message="t('Deleted')"
            :duration="UNDO_MS"
            @undo="chat.undoRemove()"
            @update:model-value="(open) => { if (!open) chat.removed = null; }"
          />
          <undo-toast
            data-test="proposal-discarded"
            :model-value="Boolean(chat.discarded)"
            :offer="chat.discarded"
            :message="t('stakesDiscarded', chat.discarded?.length ?? 0)"
            :duration="UNDO_MS"
            @undo="chat.undoDiscard()"
            @update:model-value="(open) => { if (!open) chat.settleDiscard(); }"
          />
        </div>
        <q-banner
          v-if="chat.confirmsStakes === false"
          data-test="unconfirmed"
          dense
          class="bg-warning text-dark q-mx-md"
          role="status"
        >
          <template #avatar><q-icon :name="icons.info" /></template>
          {{ t(chat.review === false ? "irisStakesUnreviewed" : "irisStakesUnconfirmed", { name: irisName }) }}
          <template v-if="chat.review === false && !features.setAside" #action>
            <q-btn data-test="ask-first" flat dense no-caps :label="t('Ask me first')" @click="chat.askFirst()" />
          </template>
        </q-banner>


        <!-- On a phone, editing a message folds the box away (its draft kept), so
             the form being edited has the room above the keyboard. -->
        <q-slide-transition>
        <div v-show="!composerFolded" class="chat-page__composer-fold">
        <!-- One panel at a time, each over the same spot. -->
        <chat-references :open="shown === 'references'" class="chat-page__attached" @update:open="closePanel()" />
        <chat-documents :open="shown === 'documents'" @update:open="closePanel()" />
        <chat-recorder :open="shown === 'recording'" :recorder="recorder" @close="closePanel()" />
        <!-- Typing `/` keeps the input focused; the `/` button puts the focus in the list instead. -->
        <chat-panel :open="shown === 'commands'" name="chat-commands-panel" :title="t('Commands')" @close="closePanel()">
          <q-list
            ref="commandsEl"
            data-test="chat-commands"
            class="chat-page__commands"
            role="listbox"
            :aria-label="t('Commands')"
            :tabindex="menuOpen ? 0 : -1"
            @keydown.down="moveCommand($event, 1)"
            @keydown.up="moveCommand($event, -1)"
            @keydown.enter.prevent="pickCommand"
            @keydown.tab.exact="pickCommand"
            @keydown.esc="closePanel"
          >
            <q-item
              v-for="(command, index) in commandList"
              :key="command.name"
              data-test="chat-command"
              class="chat-page__command"
              :dense="!narrow"
              clickable
              tabindex="-1"
              role="option"
              :active="index === commandIndex"
              active-class="chat-page__command--active"
              :aria-selected="String(index === commandIndex)"
              @mousedown.prevent
              @mouseenter="commandIndex = index"
              @click="runCommand(command)"
            >
              <q-item-section avatar class="chat-page__command-icon"><q-icon :name="command.icon" size="20px" /></q-item-section>
              <q-item-section>
                <!-- On a phone, roomy items with the help on its own line. -->
                <template v-if="narrow">
                  <q-item-label class="text-weight-medium">/{{ command.name }}</q-item-label>
                  <q-item-label caption>{{ commandHelp(command) }}</q-item-label>
                </template>
                <q-item-label v-else class="row no-wrap items-baseline">
                  <span class="text-weight-medium q-mr-sm">/{{ command.name }}</span>
                  <span class="text-caption text-grey-7 ellipsis">{{ commandHelp(command) }}</span>
                </q-item-label>
              </q-item-section>
            </q-item>
            <q-item v-if="commandList && !commandList.length" data-test="chat-command-none" :dense="!narrow">
              <q-item-section class="text-caption text-grey-7">{{ t("No commands match") }}</q-item-section>
            </q-item>
          </q-list>
        </chat-panel>
        <!-- On a phone the message gets the full width, and the tools and Send
             share a row beneath it, each still a full-size target. -->
        <form
          class="chat-page__composer row items-end no-wrap q-pa-md"
          :class="{ 'chat-page__composer--stacked': narrow }"
          data-test="composer"
          @submit.prevent="send"
        >
          <div class="chat-page__tools row no-wrap items-center" data-test="chat-tools">
            <q-btn
              v-if="features.references"
              data-test="chat-reference-open"
              round
              flat
              :color="shown === 'references' ? 'primary' : undefined"
              :icon="icons.reference"
              :aria-label="t('referToThought', { name: irisName })"
              :aria-expanded="String(shown === 'references')"
              :disable="!chat.loaded"
              @click="togglePanel('references')"
            >
              <q-tooltip>{{ t("referToThought", { name: irisName }) }}</q-tooltip>
            </q-btn>
            <q-btn
              v-if="documents.available"
              data-test="chat-documents-open"
              round
              flat
              :color="shown === 'documents' ? 'primary' : undefined"
              :icon="icons.attach"
              :aria-label="t('documentsFor', { name: irisName })"
              :aria-expanded="String(shown === 'documents')"
              @click="togglePanel('documents')"
            >
              <q-badge v-if="documents.documents.length" data-test="chat-documents-count" floating color="primary" text-color="on-primary">{{ documents.documents.length }}</q-badge>
              <q-tooltip>{{ t("documentsFor", { name: irisName }) }}</q-tooltip>
            </q-btn>
            <q-btn
              v-if="documents.available && session.canStake"
              data-test="chat-record"
              round
              flat
              :color="recording ? 'negative' : shown === 'recording' ? 'primary' : undefined"
              :icon="recording ? icons.stop : icons.record"
              :aria-label="recordLabel"
              :aria-expanded="String(shown === 'recording')"
              :disable="recorder.state.value === 'idle' && chat.running"
              @click="record"
            >
              <q-tooltip>{{ recordLabel }}</q-tooltip>
            </q-btn>
            <q-btn
              v-if="features.commands"
              data-test="chat-commands-open"
              round
              flat
              :color="shown === 'commands' ? 'primary' : undefined"
              :icon="icons.commands"
              :aria-label="t('Commands')"
              :aria-expanded="String(shown === 'commands')"
              :disable="!chat.loaded"
              @click="toggleCommands"
            >
              <q-tooltip>{{ t("Commands") }}</q-tooltip>
            </q-btn>
          </div>
          <q-input
            ref="input"
            v-model="draft"
            data-test="input"
            class="chat-page__input col"
            type="textarea"
            autogrow
            outlined
            dense
            :placeholder="t('messageIris', { name: irisName })"
            :disable="!chat.loaded"
            @keydown.enter.exact="enter"
            @keydown.down="moveCommand($event, 1)"
            @keydown.up="moveCommand($event, -1)"
            @keydown.tab.exact="pickCommand"
            @keydown.esc="closePanel"
          />
          <q-btn
            v-if="chat.running"
            data-test="stop"
            class="chat-page__send"
            round
            color="negative"
            text-color="white"
            :icon="icons.stop"
            :aria-label="t('Stop')"
            @click="stop"
          >
            <q-tooltip>{{ t("Stop and take the message back") }}</q-tooltip>
          </q-btn>
          <q-btn
            v-else
            data-test="send"
            class="chat-page__send"
            type="submit"
            round
            color="primary"
            text-color="on-primary"
            :icon="icons.send"
            :aria-label="t('Send')"
            :disable="!draft.trim() || !chat.loaded"
          >
            <q-tooltip>{{ t("Send") }}</q-tooltip>
          </q-btn>
        </form>
        </div>
        </q-slide-transition>
      </div>
    </template>
  </q-page>
</template>

<script>
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { useConversation } from "src/composables/conversation.js";
import { useRouter } from "vue-router";
import { useQuasar } from "quasar";
import { useSettingsStore } from "stores/settings";
import { storePlace, storedPlace } from "src/utils/places.js";
import { useSessionStore } from "stores/session";
import { safeMarkdown, thoughtRoute } from "src/utils/safe-markdown.js";
import { linkThoughts } from "src/utils/link-thoughts.js";
import { useThoughtPeek } from "src/composables/thought-peek.js";
import { revealBy } from "components/InlineActions.vue";
import { reshapeFrom, SETTLE_MS } from "src/utils/height-transition.js";

// Rhizome's "Discuss in chat" prompt, which its chat shows as a link to the thread.
const THREAD_PROMPT = /^Integrate \[this thread\]\((\/fourthought\?thought=[A-Za-z0-9%_.~-]+(?:&node=[A-Za-z0-9%_.~-]+)?)\)\.$/;
/** The Jot route of the thread a "Discuss in chat" prompt brings in, or null for any other message. */
export const threadPrompt = (content) => {
  const match = THREAD_PROMPT.exec(content ?? "");
  return match ? thoughtRoute(match[1]) : null;
};
import ICONS from "src/icons.js";
import { useRouteDialog } from "src/composables/route-dialog.js";
import StakeProposal from "components/StakeProposal.vue";
import ChatText from "components/ChatText.vue";
import ChatReferences from "components/ChatReferences.vue";
import ChatDocuments from "components/ChatDocuments.vue";
import ChatRecorder from "components/ChatRecorder.vue";
import ChatPanel from "components/ChatPanel.vue";
import { canRecord, useRecorder } from "src/composables/recorder.js";
import { usePageVisibility } from "src/composables/page-visibility.js";
import UndoToast from "components/UndoToast.vue";
import ThoughtReference from "components/ThoughtReference.vue";
import { splitReferences } from "src/utils/chat-references.js";
import { commandQuery, matchCommands, promptKey } from "src/utils/chat-commands.js";
import { holdUpdate } from "src/services/app-update.js";

/**
 * The conversation with one agent, whose stores and name `provideConversation`
 * gives (Iris's, when none are), as a whole page. Enter sends and Shift+Enter
 * starts a new line. While the agent works, the tool steps so far show under
 * the reply. Links to thoughts open their thread here; other links open in a
 * new tab. Stakes the agent proposes wait below the conversation until the
 * speaker stakes or discards each; a node that stakes without asking says so
 * above the input. Where the server takes them, documents for the agent to
 * read are added beside the input or dropped on the page, and a recording,
 * turned to text on the device, becomes one it proposes stakes from.
 */
// Ways to ask for an answer again, as Iris is asked them.
const REGENERATE_HINTS = [
  { key: "detail", label: "Add details", icon: ICONS.more_detail, ask: "Answer again with more detail." },
  { key: "concise", label: "More concise", icon: ICONS.more_concise, ask: "Answer again, more concisely." },
  { key: "simpler", label: "In simpler words", icon: ICONS.simpler, ask: "Answer again in simpler words." },
];

export default defineComponent({
  name: "ChatConversation",
  components: { StakeProposal, ChatReferences, ChatText, ChatDocuments, ChatRecorder, ChatPanel, ThoughtReference, UndoToast },
  props: {
    title: { type: String, required: true },
    // Whether this account may talk to the agent.
    allowed: { type: Boolean, default: true },
    // Names the reader's kept place, one for each conversation.
    placeKey: { type: String, default: "conversation" },
  },
  setup(props) {
    const { t } = useI18n();
    const { chat, documents, name: irisName, features, draft = ref("") } = useConversation();
    const router = useRouter();
    const $q = useQuasar();
    const settings = useSettingsStore();
    const session = useSessionStore();
    // A message being typed would be lost to a reload for a new version.
    watch(draft, (text) => holdUpdate("chat-draft", Boolean(text.trim())));
    onBeforeUnmount(() => holdUpdate("chat-draft", false));

    // Slash commands: typing `/` lists them, filtered by what follows.
    const commandIndex = ref(0);
    // Opened by the `/` button: lists every command without touching the
    // draft or raising a keyboard; the input takes focus once one is picked.
    const menuOpen = ref(false);
    const commandsEl = ref(null);
    const narrow = computed(() => $q.screen.lt.sm);
    const commandList = computed(() => {
      const typed = commandQuery(draft.value);
      const query = typed ?? (menuOpen.value ? "" : null);
      if (query === null || !features.commands) return null;
      return matchCommands(query, { canStake: session.canStake, attached: chat.attached.length, commands: features.commands });
    });
    watch(() => commandList.value?.length, () => {
      commandIndex.value = 0;
    });
    const commandHelp = (command) => t(command.help ?? `cmd${command.name[0].toUpperCase()}${command.name.slice(1)}Help`, { name: irisName.value });
    const input = ref(null);
    async function focusInput() {
      await nextTick();
      input.value?.focus();
    }
    async function toggleCommands() {
      if (commandList.value) {
        closeCommands();
        return;
      }
      menuOpen.value = true;
      await nextTick();
      commandsEl.value?.$el?.focus();
    }
    function closeCommands() {
      if (!commandList.value) return;
      if (commandQuery(draft.value) !== null) draft.value = "";
      menuOpen.value = false;
    }
    // Typing goes back to the input's own `/` list.
    watch(draft, () => {
      menuOpen.value = false;
    });
    // The active command stays in view as the arrows move through a long list.
    watch(commandIndex, async () => {
      await nextTick();
      commandsEl.value?.$el?.querySelector?.(".chat-page__command--active")?.scrollIntoView?.({ block: "nearest" });
    });
    function moveCommand(event, step) {
      const count = commandList.value?.length;
      if (!count) return;
      event.preventDefault();
      commandIndex.value = (commandIndex.value + step + count) % count;
    }
    function pickCommand(event) {
      if (!commandList.value?.length) return;
      event.preventDefault();
      runCommand(commandList.value[commandIndex.value]);
    }
    async function runCommand(command) {
      if (!command) return;
      menuOpen.value = false;
      if (command.action === "clear") {
        draft.value = "";
        setConfirming(true);
        return;
      }
      if (command.action === "integrate") {
        const [reference] = chat.attached;
        if (!reference || chat.running) return;
        draft.value = "";
        chat.detach(reference.id, reference.peer_id);
        const sent = chat.discuss(reference.id, reference.peer_id);
        scrollDown();
        if (!(await sent)) chat.attach(reference);
        return;
      }
      draft.value = t(promptKey(command, chat.attached.length > 0), { name: irisName.value });
      focusInput();
    }
    // The panel open above the message box. The commands show while a `/` is typed, too.
    const panel = ref(null);
    const shown = computed(() => (commandList.value ? "commands" : panel.value));
    watch(() => Boolean(commandList.value), (open) => {
      if (open) panel.value = null;
    });
    function openPanel(name) {
      closeCommands();
      panel.value = name;
    }
    function closePanel(event) {
      if (!shown.value) return;
      event?.stopPropagation();
      closeCommands();
      panel.value = null;
    }
    const togglePanel = (name) => (shown.value === name ? closePanel() : openPanel(name));

    // Files dragged onto the page are added to the documents.
    const dropping = ref(false);
    function dragOver(event) {
      if (!documents.available || !event.dataTransfer?.types?.includes("Files")) return;
      event.preventDefault();
      dropping.value = true;
    }
    function drop(event) {
      if (!dropping.value) return;
      event.preventDefault();
      dropping.value = false;
      openPanel("documents");
      documents.add([...event.dataTransfer.files]);
    }

    // What was said is saved as a document, and Iris proposes thoughts from it.
    async function saveTranscript(text) {
      const name = `Transcript-${new Date().toISOString().replace(/[:.]/g, "-")}.txt`;
      const [saved] = await documents.add([new File([text], name, { type: "text/plain" })]);
      if (!saved) return false;
      // One to review once Iris is free waits among the documents.
      if (chat.running) openPanel("documents");
      else {
        chat.reviewRecording(saved);
        scrollDown();
      }
      return true;
    }
    const recorder = useRecorder({ save: saveTranscript });
    const recording = computed(() => recorder.state.value === "recording");
    const recordLabel = computed(() => (recording.value ? t("Stop recording") : canRecord() ? t("Record what you say") : t("Dictate thoughts")));
    // Its panel can be closed, or make way for another, while it records on.
    function record() {
      if (recording.value) {
        openPanel("recording");
        recorder.stop();
      } else if (recorder.state.value === "idle") {
        openPanel("recording");
        recorder.start();
      } else togglePanel("recording");
    }
    watch(recorder.state, (state) => {
      // Words not saved ask for attention; those saved are done with.
      if (state === "draft") openPanel("recording");
      else if (state === "idle" && !recorder.problem.value && panel.value === "recording") panel.value = null;
    }, { immediate: true });

    async function clear() {
      if (await chat.clear()) await documents.clear();
    }
    const referencesOf = (content) => splitReferences(content);
    const scroller = ref(null);


    const currentStep = computed(() => {
      const last = chat.steps.at(-1);
      // Not "Thinking…": that names the model's own reasoning, shown apart.
      return last ? last.description || last.tool : t("Working");
    });
    // A last message without an answer: its run failed, or the page was left
    // before the answer came.
    const unanswered = computed(() => chat.loaded && !chat.running && chat.error?.kind !== "conflict" && chat.messages.at(-1)?.role === "user");
    const errorText = computed(() => {
      const error = chat.error;
      if (!error) return "";
      if (error.kind === "conflict") return t("chatConflict");
      if (error.kind === "forbidden") return error.message || t("irisNotEnabled", { name: irisName.value });
      if (error.kind === "network") return t("chatOffline");
      return error.message || t("chatFailed", { name: irisName.value });
    });

    // Iris sometimes names a thought by a number the reader never sees.
    const render = (text) => safeMarkdown(linkThoughts(text));

    // A thought Iris links shows beside its link while pointed at or pressed.
    const peeking = useThoughtPeek();
    function follow(event) {
      const link = event.target.closest?.("a[data-route]");
      if (!link) return;
      event.preventDefault();
      if (peeking.swallowClick(event)) return;
      peeking.hide();
      router.push(link.getAttribute("data-route"));
    }

    // Editing one of the speaker's messages in place: its text without the
    // thoughts it refers to, which stay with it.
    const editing = ref(null);
    // The message box steps aside on a phone while one of the messages above is edited.
    const composerFolded = computed(() => narrow.value && editing.value !== null);
    const editDraft = ref("");
    const editReferences = ref([]);
    const editFinding = ref(false);
    // A message turning into its form (and back) eases between their sizes.
    const bubbleOf = (index) => document.querySelector(`[data-message-index="${index}"] .chat-page__message`);
    function reshaping(index, change) {
      const el = bubbleOf(index);
      const from = el ? { width: el.offsetWidth, height: el.offsetHeight } : null;
      change();
      nextTick(() => reshapeFrom(bubbleOf(index), from));
    }
    function cancelEdit() {
      const index = editing.value;
      if (index === null) return;
      reshaping(index, () => (editing.value = null));
    }
    function startEdit(index) {
      const { text, references } = splitReferences(chat.messages[index].content);
      if (editing.value !== null && editing.value !== index) editing.value = null;
      reshaping(index, () => (editing.value = index));
      editDraft.value = text;
      editReferences.value = references.map(({ id, peer_id, type, thought }) => ({ id, peer_id, type, thought }));
      editFinding.value = false;
      setTimeout(revealEdit, SETTLE_MS);
    }
    // The form being edited shows whole between the chat's bars and above a
    // phone's keyboard, as a reply form does in a thread.
    function revealEdit() {
      if (editing.value === null) return;
      const by = revealBy(document.querySelector('[data-test="message-edit"]'));
      if (by) globalThis.scrollBy?.({ top: by, behavior: "smooth" });
    }
    globalThis.visualViewport?.addEventListener("resize", revealEdit);
    onBeforeUnmount(() => globalThis.visualViewport?.removeEventListener("resize", revealEdit));
    // Opening or closing the thoughts to attach changes its height.
    watch(editFinding, () => setTimeout(revealEdit, 300));
    async function saveEdit(index) {
      const text = editDraft.value.trim();
      if (!text) return;
      editing.value = null;
      if (await chat.edit(index, text, editReferences.value)) scrollDown();
    }
    // Asking for an answer again, and how it should differ (said to the model).
    const regenerateHint = ref("");
    function regenerate(index, hint = "") {
      regenerateHint.value = "";
      chat.regenerate(index, hint);
      scrollDown();
    }
    // Which of an answer's versions is shown.
    const versionOf = (message) => Math.max(0, message.versions?.findIndex((v) => v.content === message.content) ?? 0);
    // A deletion can be undone for a while (`UndoToast`), then the offer goes.
    const UNDO_MS = 10000;
    usePageVisibility({
      // Leaving takes the offer to undo a discard with it, so the node need not wait for this device to come back.
      left: () => chat.settleDiscard(),
      // One staked or discarded on another device meanwhile goes here too.
      shown: () => { if (chat.loaded && !chat.running) chat.loadProposals(); },
    });

    // The page scrolls, not the messages: its own scrollbar, at its edge.
    const headerEl = ref(null);
    const page = () => document.scrollingElement ?? document.documentElement;
    const nearBottom = (px) => page().scrollHeight - window.scrollY - window.innerHeight < px;
    // The top of what can be read: just under the sticky header.
    const viewTop = () => headerEl.value.getBoundingClientRect().bottom;

    async function scrollDown() {
      await nextTick();
      window.scrollTo({ left: 0, top: page().scrollHeight });
    }

    // The reader's place in the conversation, by message, kept through
    // leaving the page and refreshing it (src/utils/places.js). At the bottom
    // it is the bottom, where what is new appears; otherwise the message at
    // the top of the view and how far below the top its top edge was.
    const AT_BOTTOM_PX = 80;
    let placed = false;
    let noting = null;
    function placeNow() {
      const el = scroller.value;
      if (!el || !placed) return null;
      if (nearBottom(AT_BOTTOM_PX)) return { bottom: true };
      const top = viewTop();
      const first = [...el.querySelectorAll("[data-message-index]")].find((item) => item.getBoundingClientRect().bottom > top);
      if (!first) return { bottom: true };
      return { index: Number(first.dataset.messageIndex), offset: first.getBoundingClientRect().top - top, count: chat.messages.length };
    }
    function noteScroll() {
      clearTimeout(noting);
      noting = setTimeout(() => {
        const place = placeNow();
        if (place) storePlace("chat", props.placeKey, place.bottom ? null : place);
      }, 150);
    }
    /** Puts the reader back where they were, or at the bottom. */
    async function placeReader() {
      await nextTick();
      const el = scroller.value;
      const place = storedPlace("chat", props.placeKey);
      // A conversation since cleared or replaced is not where they were.
      const item = place && place.count <= chat.messages.length ? el?.querySelector(`[data-message-index="${place.index}"]`) : null;
      if (el && item) window.scrollBy({ left: 0, top: item.getBoundingClientRect().top - viewTop() - place.offset });
      else await scrollDown();
      placed = true;
    }

    // A touch keyboard's Enter adds a line; Send sends. A hardware keyboard's
    // Enter sends and Shift+Enter adds a line.
    const touch = globalThis.matchMedia?.("(pointer: coarse)").matches ?? false;
    function enter(event) {
      if (commandList.value?.length) {
        event.preventDefault();
        runCommand(commandList.value[commandIndex.value]);
        return;
      }
      if (touch) return;
      event.preventDefault();
      send();
    }

    async function stop() {
      const text = await chat.stop();
      if (!text || draft.value || threadPrompt(text)) return;
      // The message comes back to the box, and its thoughts back above it.
      const { text: own, references } = splitReferences(text);
      draft.value = own;
      for (const reference of references) chat.attach(reference);
    }

    async function send() {
      const text = draft.value.trim();
      if (!text || chat.running || !chat.loaded) return;
      draft.value = "";
      const sent = chat.send(text);
      scrollDown();
      if (!(await sent) && !draft.value) draft.value = text;
    }

    const { open: confirming, setOpen: setConfirming } = useRouteDialog("clear-chat");
    // The page is exactly the viewport's height, so only the messages scroll
    // and the composer stays at the bottom.
    // At least the window's height, so a short conversation keeps the composer at the bottom.
    const fill = (offset, height) => ({ minHeight: `${height - offset}px` });

    watch(
      // A string, which changes only when one of them does (a new array would every time).
      () => [chat.messages.length, chat.steps.length, chat.running, Boolean(chat.error), chat.proposals.length].join(),
      // Measured before the change renders: a reader at the bottom follows it, and so does
      // one who has just sent a message; one reading further up keeps their place, also
      // when the answer they are reading ends and what it proposed comes in below.
      (now, before) => {
        const sent = Number(now.split(",")[0]) > Number(before?.split(",")[0]) && chat.messages.at(-1)?.role === "user";
        if (placed && (sent || nearBottom(80))) scrollDown();
      },
    );
    // The answer as it is written: followed only by a reader already at the
    // bottom, so one reading further up keeps their place.
    watch(
      () => chat.streaming.length + chat.thinking.length,
      () => {
        if (nearBottom(80)) scrollDown();
      },
    );

    onMounted(() => {
      if (props.allowed && documents.available === null) documents.load();
      if (props.allowed && !chat.loaded && !chat.loading) chat.load().then(placeReader);
      else if (chat.loaded) placeReader();
    });
    window.addEventListener("scroll", noteScroll, { passive: true });
    onBeforeUnmount(() => {
      clearTimeout(noting);
      window.removeEventListener("scroll", noteScroll);
    });
    watch(() => props.allowed, (now) => {
      if (now && documents.available === null) documents.load();
      // Known only after the page opened (a refresh): place the reader once it loads.
      if (now && !chat.loaded && !chat.loading) chat.load().then(placeReader);
    });

    // A reply to a waiting proposal sits further in.
    const indent = (depth) => ({ "data-depth": depth, style: depth ? { marginLeft: `${Math.min(depth, 3) * 20}px` } : undefined });

    return {
      indent,
      UNDO_MS,
      input,
      commandList,
      commandIndex,
      commandHelp,
      regenerateHint,
      versionOf,
      REGENERATE_HINTS,
      openRoute: (route) => {
        peeking.hide();
        router.push(route);
      },
      peeking,
      toggleCommands,
      menuOpen,
      commandsEl,
      narrow,
      shown,
      togglePanel,
      closePanel,
      record,
      moveCommand,
      pickCommand,
      runCommand,
      documents,
      session,
      dropping,
      dragOver,
      drop,
      recorder,
      recordLabel,
      recording,
      clear,
      referencesOf,
      irisName,
      t,
      icons: ICONS,
      chat,
      settings,
      draft,
      scroller,
      headerEl,
      editing,
      composerFolded,
      cancelEdit,
      editDraft,
      editReferences,
      editFinding,
      touch,
      startEdit,
      saveEdit,
      regenerate,
      features,
      currentStep,
      unanswered,
      errorText,
      threadPrompt,
      render,
      follow,
      send,
      enter,
      stop,
      confirming,
      setConfirming,
      fill,
    };
  },
});
</script>

<style scoped>
.chat-page {
  max-width: 900px;
  margin: 0 auto;
  width: 100%;
}
.chat-page--dropping {
  outline: 2px dashed var(--q-primary);
  outline-offset: -4px;
}
.chat-page__messages {
  /* Fills a short page, and grows with a long one: the page scrolls. */
  flex: 1 0 auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding-top: 12px;
  padding-bottom: 12px;
}
.chat-page__empty {
  margin: auto;
  text-align: center;
  max-width: 28em;
}
.chat-page__header {
  position: sticky;
  top: var(--jot-header-height, 50px);
  z-index: 2;
  /* The same height whether or not its buttons, some known only later, show. */
  min-height: 56px;
  padding-top: 4px;
  padding-bottom: 4px;
  gap: 8px;
  background: var(--jot-surface);
  box-shadow: 0 4px 6px -2px rgba(0, 0, 0, 0.35);
}
.body--dark .chat-page__header {
  box-shadow: 0 4px 6px -2px rgba(0, 0, 0, 0.6);
}
.chat-page__message {
  max-width: 88%;
  font-size: 1.05rem;
}
.chat-page__message--user {
  align-self: flex-end;
  background: var(--q-primary);
  color: var(--jot-on-primary);
  border-radius: 14px 14px 4px 14px;
  padding: 8px 12px;
}
.chat-page__message--user a {
  color: inherit;
  font-weight: 500;
  text-decoration: underline;
  text-underline-offset: 2px;
}
/* A message and, under it, what can be done with it. */
.chat-page__turn {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  max-width: 88%;
}
.chat-page__turn--user {
  align-self: flex-end;
  align-items: flex-end;
}
/* Iris's answers are read, not chatted: they take the whole width. */
.chat-page__turn--assistant,
.chat-page__message--assistant {
  align-self: stretch;
  max-width: 100%;
}
.chat-page__turn .chat-page__message {
  max-width: 100%;
}
.chat-page__turn--editing {
  width: 88%;
}
/* Always there, but quiet until wanted. */
.chat-page__actions {
  margin: 0 -4px;
  opacity: 0.5;
  transition: opacity 0.15s;
}
.chat-page__turn:hover .chat-page__actions,
.chat-page__actions:focus-within {
  opacity: 1;
}
/* On touch screens, room for a finger. */
@media (pointer: coarse), (hover: none) {
  .chat-page__actions {
    gap: 4px;
    margin-top: 2px;
  }
  .chat-page__actions .q-btn {
    min-width: 44px;
    min-height: 44px;
  }
}
.chat-page__edit {
  min-width: min(60vw, 420px);
  font-size: inherit;
}
/* A message being edited is a plain card, with room for its thoughts. */
.chat-page__message--user.chat-page__message--editing {
  --chat-ink: rgba(0, 0, 0, 0.87);
  width: 100%;
  background: var(--jot-surface);
  color: var(--chat-ink);
  border: 2px solid var(--q-primary);
}
.body--dark .chat-page__message--user.chat-page__message--editing {
  --chat-ink: #fff;
}
.chat-page__edit :deep(.q-field__control),
.chat-page__edit :deep(.q-field__native) {
  color: var(--chat-ink);
  font-size: inherit;
  line-height: 1.5;
}
.chat-page__version {
  min-width: 2.5em;
  line-height: 1;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
/* A linked thought, shown over the conversation by its link. */
.chat-page__peek {
  position: fixed;
  z-index: 3000;
  background: var(--jot-surface);
  border-radius: 8px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.3);
}
.chat-page__markdown :deep(a[data-route]) {
  -webkit-touch-callout: none;
}
.chat-page__toast {
  position: absolute;
  bottom: 100%;
  left: 0;
  right: 0;
  display: flex;
  justify-content: center;
  padding: 0 16px 8px;
  pointer-events: none;
}
.chat-page__toast > * {
  pointer-events: auto;
  width: min(420px, 100%);
}
.chat-page__message--user .chat-page__who {
  color: inherit !important;
  opacity: 0.75;
}
.chat-page__text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.chat-page__references {
  gap: 8px;
  margin-top: 8px;
  min-width: min(320px, 70vw);
}
.chat-page__markdown {
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.chat-page__markdown :deep(p) {
  margin: 0 0 0.6em;
}
.chat-page__markdown :deep(p:last-child) {
  margin-bottom: 0;
}
.chat-page__markdown :deep(pre) {
  overflow-x: auto;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--jot-surface-hover);
}
.chat-page__markdown :deep(code) {
  font-size: 0.9em;
}
/* Tables sit on a solid surface (never the page texture), ruled and padded; a wide one scrolls sideways. */
.chat-page__markdown :deep(table) {
  display: block;
  width: max-content;
  max-width: 100%;
  overflow-x: auto;
  margin: 0.2em 0 0.8em;
  border-collapse: collapse;
  border: 1px solid var(--jot-surface-hover);
  border-radius: 6px;
  background: var(--jot-surface);
  font-size: 0.95em;
  line-height: 1.4;
  overflow-wrap: normal;
}
.chat-page__markdown :deep(th),
.chat-page__markdown :deep(td) {
  padding: 6px 12px;
  text-align: left;
  vertical-align: top;
  min-width: 4em;
  max-width: 32em;
}
/* A phone scrolls a wide table rather than wrapping its words one or two a line. */
@media (max-width: 599px) {
  .chat-page__markdown :deep(th),
  .chat-page__markdown :deep(td) {
    padding: 6px 8px;
    min-width: 9em;
  }
}
.chat-page__markdown :deep(th) {
  background: var(--jot-surface-tint);
  font-weight: 600;
  white-space: nowrap;
}
.chat-page__markdown :deep(tr + tr td),
.chat-page__markdown :deep(tbody tr:first-child td) {
  border-top: 1px solid var(--jot-surface-hover);
}
.chat-page__markdown :deep(th[align="right"]),
.chat-page__markdown :deep(td[align="right"]) {
  text-align: right;
}
.chat-page__markdown :deep(th[align="center"]),
.chat-page__markdown :deep(td[align="center"]) {
  text-align: center;
}
.chat-page__markdown :deep(a) {
  color: var(--jot-primary-ink, var(--q-primary));
}
.chat-page__result {
  white-space: pre-wrap;
}
.chat-page__thinking {
  margin: 0 -8px 4px;
}
.chat-page__thinking-text {
  white-space: pre-wrap;
  padding: 0 8px 8px;
  max-height: 40vh;
  overflow-y: auto;
}
/* No surface of its own: the attached thoughts bring theirs, the composer its own. */
.chat-page__bottom {
  position: sticky;
  bottom: var(--jot-footer-height, 0px);
  z-index: 2;
}
.chat-page__composer {
  position: relative;
  z-index: 1;
  gap: 8px;
  background: var(--jot-surface);
  box-shadow: 0 -4px 6px -2px rgba(0, 0, 0, 0.2);
}
.body--dark .chat-page__composer {
  box-shadow: 0 -4px 6px -2px rgba(0, 0, 0, 0.6);
}
.chat-page__attached :deep(.chat-references__list) {
  padding: 8px 16px 0;
}
.chat-page__commands:focus {
  outline: none;
}
.chat-page__command {
  padding: 4px 8px;
  border-radius: 4px;
}
.chat-page__command--active {
  color: inherit;
  background: var(--jot-surface-hover);
}
.chat-page__command-icon {
  min-width: 36px;
}
.chat-page__tools {
  gap: 8px;
}
.chat-page__composer--stacked {
  display: grid;
  grid-template-columns: 1fr auto;
  grid-template-areas:
    "input input"
    "tools send";
  align-items: center;
  row-gap: 8px;
  column-gap: 8px;
  padding-top: 12px;
  padding-bottom: 8px;
}
.chat-page__composer--stacked .chat-page__input {
  grid-area: input;
}
.chat-page__composer--stacked .chat-page__tools {
  grid-area: tools;
  gap: 4px;
}
.chat-page__composer--stacked .chat-page__send {
  grid-area: send;
}
</style>

<style>
/* A thought referred to in the speaker's own message sits on the page's
   surface, not a tint of the bubble's colour, so its author, meters and date
   read as they do in the feed whatever the theme colour. (Unscoped: the strip
   is another component's root, and its own hover rule must lose.) */
/* A ring of the surface keeps the type's stripe apart from the bubble,
   which may be the same colour (a statement on primary green). */
.chat-page__message--user .thought-strip {
  background: var(--jot-surface);
  color: rgba(0, 0, 0, 0.87);
  box-shadow: 0 0 0 2px var(--jot-surface);
}
.body--dark .chat-page__message--user .thought-strip {
  color: #fff;
}
.chat-page__message--user .thought-strip.thought-reference:hover {
  background: color-mix(in srgb, var(--jot-surface) 90%, #7f7f7f);
}
</style>
