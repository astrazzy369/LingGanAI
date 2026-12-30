<script setup lang="ts">
import {copyDirection,copyDirections} from '../../shared/copy-directions'
import CreationChoices from './CreationChoices.vue'
defineProps<{modelValue?:string;disabled?:boolean}>()
const emit=defineEmits<{'update:modelValue':[value:string]}>()
const options=copyDirections.map(({name})=>({value:name,label:name}))
</script>
<template>
 <div class="copy-direction">
  <CreationChoices label="创作方向" :options="options" :disabled="disabled" :model-value="copyDirection(modelValue).name" @update:model-value="emit('update:modelValue',String($event))"/>
  <p class="data-help" aria-live="polite">{{copyDirection(modelValue).help}}</p>
 </div>
</template>
<style scoped>
.copy-direction{margin-bottom:15px}
.copy-direction :deep(.creation-choice-field){margin-bottom:6px}
.copy-direction :deep(.creation-choices){display:grid;grid-template-columns:repeat(2,minmax(0,1fr));grid-auto-flow:row;gap:5px}
.copy-direction :deep(button){min-height:35px}
.copy-direction .data-help{line-height:1.55;margin:0}
</style>
