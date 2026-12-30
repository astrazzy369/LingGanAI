<script setup lang="ts">
defineProps<{
    offset: number;
    nextOffset: number | null;
    loading: boolean;
}>();
defineEmits<{
    page: [
        offset: number
    ];
}>();
</script>
<template>
  <nav class="admin-pager" aria-label="列表分页">
    <button class="secondary-button" :disabled="loading||offset===0" @click="$emit('page',Math.max(0,offset-20))">
      上一页
    </button>
    <span>
      第 {{Math.floor(offset/20)+1}} 页
    </span>
    <button class="secondary-button" :disabled="loading||nextOffset===null" @click="$emit('page',nextOffset!)">
      下一页
    </button>
  </nav>
</template>
