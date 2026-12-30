<script setup lang="ts">
import {washModels} from '../../shared/photo-wash'
const camera=defineModel<string>()
defineProps<{disabled?:boolean}>()
</script>
<template>
 <label class="live-camera">拍摄机型
  <select :value="camera||''" :disabled="disabled" @change="camera=($event.target as HTMLSelectElement).value||undefined">
   <option value="">不设置</option>
   <option v-for="model in washModels" :key="model">{{model}}</option>
  </select>
 </label>
</template>
<style scoped>
.live-camera{display:grid;grid-template-columns:6.25em minmax(0,1fr);align-items:center;gap:8px;margin:0;font-size:13px}
.live-camera select{box-sizing:border-box;font-size:12px;min-width:0;width:100%;height:var(--control,36px);padding:4px 7px;background:var(--lg-field);color:var(--lg-text);border:1px solid var(--lg-line);border-radius:8px}
</style>
