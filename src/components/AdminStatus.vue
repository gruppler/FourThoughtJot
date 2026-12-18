<template>
  <div
    v-if="status"
    data-test="admin-status"
    role="status"
    class="text-body2"
    :class="status.error ? 'text-negative' : 'text-positive'"
  >
    {{ status.text }}
  </div>
</template>

<script>
import { defineComponent } from "vue";

// The outcome of an admin action, as `useAdminAction` reports it.
export default defineComponent({
  name: "AdminStatus",
  props: { status: { type: Object, default: null } }
});
</script>
