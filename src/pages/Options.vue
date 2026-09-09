<template>
  <q-page class="page-options non-selectable" padding>
    <!-- Dark Mode -->
    <q-item tag="label" clickable v-ripple>
      <q-item-section avatar>
        <q-icon name="dark_mode" />
      </q-item-section>
      <q-item-section>
        {{ $t("Dark Mode") }}
      </q-item-section>
      <q-item-section side>
        <q-toggle v-model="darkMode" color="primary" />
      </q-item-section>
    </q-item>

    <q-separator />

    <!-- Rhizome Servers -->
    <div v-if="servers.length === 0" class="q-pa-md text-center text-grey-7">
      {{ $t("No servers configured. Click 'Add Server' to get started.") }}
    </div>

    <draggable v-model="servers" group="servers" item-key="id" handle=".handle" class="q-mb-md">
      <template #item="{ element: server, index: i }">
        <q-card class="q-mb-sm" flat bordered>
          <q-card-section>
            <div class="row q-gutter-sm q-col-gutter-md">
              <q-input
                class="col-6"
                :label="$t('Name')"
                v-model="server.name"
                @update:model-value="updateServer(i, 'name', $event)"
                :debounce="500"
                :hint="$t('Friendly name for this server')"
              >
                <template v-slot:prepend>
                  <q-icon name="server" class="handle cursor-move" />
                </template>
              </q-input>

              <q-input
                class="col-6"
                :label="$t('Address')"
                v-model="server.address"
                @update:model-value="updateServer(i, 'address', $event)"
                :debounce="500"
                :hint="$t('Full URL with protocol, e.g. https://rhizome.example.com')"
                :error="!isValidAddress(server.address) && !!server.address"
                :error-message="$t('Must be a valid origin with protocol (http:// or https://)')"
              />
            </div>
          </q-card-section>

          <q-card-section class="q-pt-none">
            <div class="row items-center q-gutter-sm">
              <q-btn
                v-if="server.connected"
                :label="$t('Disconnect')"
                icon="connected"
                color="negative"
                flat
                dense
                @click="disconnect(server)"
                class="col"
              />
              <q-btn
                v-else
                :label="$t('Test Connection')"
                icon="connect"
                color="primary"
                :loading="isConnecting[server.id]"
                @click="connect(server)"
                class="col"
              />

              <q-btn
                flat
                color="negative"
                icon="delete"
                @click="deleteServer(i)"
                aria-label="Delete server"
              >
                <q-tooltip>{{ $t('Delete this server') }}</q-tooltip>
              </q-btn>
            </div>
          </q-card-section>

          <q-card-section v-if="server.connected && !store.isAuthenticated(server.id)" class="q-pt-none">
            <div class="row q-gutter-sm items-end">
              <q-input
                class="col"
                v-model="loginForms[server.id].name"
                :label="$t('Login Name')"
                dense
                @keyup.enter="login(server)"
              />
              <q-input
                class="col"
                v-model="loginForms[server.id].password"
                :label="$t('Password')"
                type="password"
                dense
                @keyup.enter="login(server)"
              />
              <q-btn
                :label="$t('Log In')"
                icon="login"
                color="primary"
                dense
                :loading="isLoggingIn[server.id]"
                @click="login(server)"
              />
            </div>
          </q-card-section>

          <q-card-section v-if="server.connected && store.isAuthenticated(server.id)" class="q-pt-none">
            <div class="row items-center q-gutter-sm">
              <q-icon name="check_circle" color="positive" />
              <span class="text-positive">{{ $t('Logged in') }}</span>
              <q-space />
              <q-btn
                :label="$t('Log Out')"
                icon="logout"
                color="negative"
                flat
                dense
                :loading="isLoggingOut[server.id]"
                @click="logout(server)"
              />
            </div>
          </q-card-section>
        </q-card>
      </template>
    </draggable>

    <q-btn
      :label="$t('Add Server')"
      icon="add"
      color="primary"
      @click="addServer"
      class="q-mt-md"
    />
  </q-page>
</template>

<script>
import draggable from "vuedraggable";
import { uid, useQuasar } from "quasar";
import { computed, reactive, ref } from "vue";
import { useMainStore } from "stores/main";
import { useI18n } from "vue-i18n";
import { normalizeBase } from "src/services/fourthought";

export default {
  name: "PageOptions",
  components: { draggable },
  setup () {
    const store = useMainStore();
    const $q = useQuasar();
    const { t } = useI18n();
    const isConnecting = ref({});
    const isLoggingIn = ref({});
    const isLoggingOut = ref({});
    const loginForms = reactive({});

    const darkMode = computed({
      get: () => store.dark,
      set: (mode) => store.setDark(mode)
    });

    const servers = computed({
      get: () => store.servers,
      set: (value) => store.updateServers(value)
    });

    function isValidAddress (addr) {
      if (!addr) return true;
      try { return !!normalizeBase(addr); } catch { return false; }
    }

    async function connect(server) {
      try {
        isConnecting.value[server.id] = true;
        const ok = await store.connectServer(server);
        $q.notify({ type: ok ? 'positive' : 'negative', icon: ok ? 'connected' : 'error', message: ok ? t('Connected to Rhizome') : t('Failed to connect') });
      } catch (error) {
        $q.notify({ type: 'negative', icon: 'error', message: error.message || String(error) });
      } finally {
        isConnecting.value[server.id] = false;
      }
    }

    function disconnect(server) {
      store.disconnectServer(server.id);
      $q.notify({ type: 'info', icon: 'connect', message: t('Disconnected') });
    }

    function addServer() {
      const id = uid();
      loginForms[id] = { name: "", password: "" };
      store.addServer({ id, name: "", address: "", connected: false });
    }

    function updateServer(index, key, value) {
      const s = { ...servers.value[index], [key]: value, connected: false };
      store.updateServer({ index, server: s });
    }

    function deleteServer(index) {
      const id = servers.value[index].id;
      delete loginForms[id];
      store.removeServer(index);
    }

    async function login(server) {
      const form = loginForms[server.id];
      if (!form || !form.name || !form.password) return;
      try {
        isLoggingIn.value[server.id] = true;
        const data = await store.loginServer(server.id, form.name, form.password);
        if (data.authenticated) {
          $q.notify({ type: 'positive', message: t('Logged in') });
          form.name = "";
          form.password = "";
        } else {
          $q.notify({ type: 'negative', message: data.error || t('Login failed') });
        }
      } catch (error) {
        $q.notify({ type: 'negative', message: error.message || String(error) });
      } finally {
        isLoggingIn.value[server.id] = false;
      }
    }

    async function logout(server) {
      try {
        isLoggingOut.value[server.id] = true;
        await store.logoutServer(server.id);
        $q.notify({ type: 'positive', message: t('Logged out') });
      } catch (error) {
        $q.notify({ type: 'negative', message: error.message || String(error) });
      } finally {
        isLoggingOut.value[server.id] = false;
      }
    }

    return { darkMode, servers, isConnecting, isLoggingIn, isLoggingOut, loginForms, connect, disconnect, addServer, updateServer, deleteServer, login, logout, isValidAddress, store };
  }
};
</script>

<style lang="scss">
.page-options {
  max-width: $breakpoint-xs;
  margin: 0 auto;
}
</style>