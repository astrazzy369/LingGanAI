<script setup lang="ts">
import {ref,watch} from 'vue'
const props=defineProps<{modelValue:string}>()
const emit=defineEmits<{'update:modelValue':[text:string]}>()
const enabled=ref(!!props.modelValue)
const draft=ref('')
watch(()=>props.modelValue,value=>{if(value)enabled.value=true})
function toggle(){
 if(enabled.value)draft.value=props.modelValue
 enabled.value=!enabled.value
 emit('update:modelValue',enabled.value?draft.value:'')
}
</script>
<template>
 <div class="motion-input">
  <button type="button" role="switch" :aria-checked="enabled" @click="toggle">自定义要求<i/></button>
  <textarea v-if="enabled" :value="modelValue" aria-label="自定义要求" maxlength="600" rows="2" placeholder="填写动作或镜头要求（最多 600 字）" @input="emit('update:modelValue',($event.target as HTMLTextAreaElement).value)"/>
 </div>
</template>
<style scoped>
.motion-input button{width:100%;display:flex;justify-content:space-between;align-items:center;background:transparent;color:inherit;border:0;padding:6px 0}
i{background:#777782;padding:3px;width:38px;border-radius:16px;box-sizing:border-box}
i:before{content:'';display:block;background:white;width:16px;height:16px;border-radius:50%}
[aria-checked=true] i{background:var(--lg-accent)}
[aria-checked=true] i:before{margin-left:auto}
textarea{width:100%;min-height:58px}
</style>
