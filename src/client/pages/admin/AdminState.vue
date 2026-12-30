<script setup lang="ts">
defineProps<{
    loading?: boolean;
    error?: string;
    message?: string;
    empty?: boolean;
}>();
defineEmits<{
    retry: [
    ];
}>();
</script>
<template>
  <p v-if="error" class="data-error" role="alert">
    {{error}}
    <button class="secondary-button" :disabled="loading" @click="$emit('retry')">
      重新读取
    </button>
  </p>
  <p v-if="message" class="data-success" role="status">
    {{message}}
  </p>
  <p v-if="loading" class="admin-empty" role="status">
    正在读取管理数据…
  </p>
  <p v-else-if="empty&&!error" class="admin-empty">
    暂无符合条件的记录。
  </p>
</template>
