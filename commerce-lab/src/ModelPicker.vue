<script setup>
import {computed} from 'vue'
import {pricing,modelLabel} from './studio'
import {alternatives,nodePurpose,routeLabel,nodeRouteIssue} from '../model-routing.mjs'
const props=defineProps(['type','data','locked'])
defineEmits(['edit'])
const node=computed(()=>({...props.data,type:props.type}))
const purpose=computed(()=>nodePurpose(node.value))
const options=computed(()=>alternatives(pricing.value,purpose.value).map(m=>{
 const n={...node.value,route:m.route}
 const issue=nodeRouteIssue(pricing.value,n,n)
 return {id:m.route,label:routeLabel(m),issue}
}))
</script>
<template>
 <div class="personalModel nodrag nowheel nopan">
  <select v-if="options.length" :aria-label="modelLabel[purpose]+'模型'" :disabled="locked"
   :value="data.route||''" @change="data.route=$event.target.value;$emit('edit')">
   <option value="">默认 · {{options[0].label}}</option>
   <option v-if="data.route&&!options.some(o=>o.id===data.route)" :value="data.route" disabled>原模型已停用，请重新选择</option>
   <option v-for="o in options" :key="o.id" :value="o.id" :disabled="!!o.issue">{{o.label}}{{o.issue?' · '+o.issue:''}}</option>
  </select>
  <a v-else href="/app/settings/models" target="_blank" rel="noopener">＋ 配置{{modelLabel[purpose]}}模型 ↗</a>
 </div>
</template>
<style scoped>
.personalModel{min-width:0}
.personalModel select{display:block;width:100%;min-width:0;text-overflow:ellipsis;padding:8px;font-size:13px}
.personalModel a{color:var(--lg-accent);font-size:13px}
</style>
