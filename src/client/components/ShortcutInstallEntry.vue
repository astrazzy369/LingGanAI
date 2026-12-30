<script setup lang="ts">
import { computed, ref, watch } from 'vue'
const props = defineProps<{ batch?: boolean; url?: string }>(),
  complete = ref(false)
const key = computed(() => `linggan-ios-shortcuts-guide-seen-${props.batch ? 'batch' : 'single'}`)
watch(
  key,
  () => {
    try {
      complete.value = localStorage.getItem(key.value) === '1'
    } catch {
      complete.value = false
    }
  },
  { immediate: true },
)
function remember(event: Event) {
  complete.value = (event.target as HTMLInputElement).checked
  try {
    localStorage.setItem(key.value, complete.value ? '1' : '0')
  } catch {}
}
</script>
<template>
  <section class="shortcut-install-entry" :data-shortcut-kind="batch ? 'batch' : 'single'">
    <p v-if="url">
      <a class="secondary-button" :href="url" target="_blank" rel="noopener noreferrer"
        >安装{{ batch ? '批量' : '单张' }}快捷指令</a
      >
    </p>
    <p v-if="!complete" class="data-help">
      请先安装 Actions，再添加「{{ batch ? '灵感Live批量保存' : '灵感Live图保存' }}」。
    </p>
    <details :key="key">
      <summary>{{ complete ? '已设置 · 查看' : '首次使用？查看' }}{{ batch ? '批量' : '单张' }}设置教程</summary>
      <p v-if="!url" class="data-help">暂未提供安装链接，请按下方步骤手动设置。</p>
      <slot /><label
        ><input type="checkbox" :checked="complete" @change="remember" /> 已完成{{
          batch ? '批量' : '单张'
        }}设置</label
      >
    </details>
  </section>
</template>
<style scoped>
.shortcut-install-entry {
  margin: 18px 0;
  padding: 14px;
  border: 1px solid var(--lg-line);
  border-radius: 10px;
}
summary {
  cursor: pointer;
}
label {
  display: block;
  margin-top: 12px;
}
</style>
