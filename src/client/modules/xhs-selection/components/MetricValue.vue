<script setup lang="ts">
import { computed } from 'vue'
import type { Metric } from '../types'
const props=defineProps<{metric:Metric|undefined;prefix?:string}>()
const known=computed(()=>props.metric?.precision!=='unknown'&&props.metric?.value!=null&&!!props.metric?.raw?.trim())
const title=computed(()=>!known.value?'未能识别数值，原值：'+(props.metric?.raw??'未提供'):props.metric?.precision==='lower_bound'?'下界估算，用于排序；不是精确值':props.metric?.precision==='approximate'?'近似估算值':'')
</script>
<template><span class="xr-metric" :title="title">{{known?(prefix??'')+metric!.raw!.trim():'—'}}<small v-if="known&&(metric?.precision==='lower_bound'||metric?.precision==='approximate')">估</small></span></template>
