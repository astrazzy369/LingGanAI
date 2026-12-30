<script setup lang="ts">
import {ref,watch} from 'vue'
import {observeWashed} from '../services/wash-badges'
const props=defineProps<{image?:string;canvas?:boolean;mini?:boolean}>()
const washed=ref(false),reason=ref('')
watch(()=>[props.image,props.canvas],(_,__,cleanup)=>{
 washed.value=false;reason.value=''
 if(props.image)cleanup(observeWashed(props.image,!!props.canvas,skip=>{washed.value=!skip;reason.value=skip??''}))
},{immediate:true,flush:'sync'})
</script>
<template>
 <span v-if="washed" class="delivery-badge" :class="{mini}">
  <svg v-if="!mini" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
   <path d="M6 2 7.25 5.75 11 7 7.25 8.25 6 12 4.75 8.25 1 7l3.75-1.25ZM12 1v4M10 3h4m-2 7v4m-2-2h4" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" stroke-linecap="round"/>
  </svg>已洗图
 </span>
 <span v-else-if="reason" class="delivery-badge skipped" :class="{mini}" :aria-label="reason" :title="reason">
  {{mini?'未洗图':reason.includes('来源信息')?'未洗图 · 含来源信息':'未洗图 · 保留原图'}}
 </span>
</template>
<style scoped>
.delivery-badge{position:absolute;top:8px;left:8px;z-index:4;display:inline-flex;align-items:center;gap:4px;
 padding:4px 7px;border-radius:6px;background:#0f1d2ded;color:#92efff;box-shadow:inset 0 0 0 1px #9cefff42,0 1px 6px #0002;
 font:650 12px/1.3 system-ui;white-space:nowrap;pointer-events:none}
.delivery-badge.mini{top:4px;left:4px;font-size:10px;padding:2px 4px}
.delivery-badge.skipped{background:#30271eef;color:#ffdb9c;max-width:calc(100% - 52px);overflow:hidden;display:block;text-overflow:ellipsis}
</style>
