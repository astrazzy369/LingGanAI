<script setup lang="ts">
import { ref,watch } from 'vue'
const props=defineProps<{url?:string|null;title:string;category?:string;sample?:boolean}>();const broken=ref(false);watch(()=>props.url,()=>broken.value=false)
</script>
<template><div class="xr-cover" :class="category==='美味佳肴'?'food':category==='化妆美容'?'beauty':'home'"><img v-if="url&&!broken" :src="url" :alt="title" referrerpolicy="no-referrer" loading="lazy" @error="broken=true"><template v-else><span class="cover-label">{{url?'封面暂不可用':sample?'SAMPLE · 样例封面':'暂无可用封面'}}</span><div class="cover-shape"><i/><i/><i/></div><strong>{{title.slice(0,18)}}</strong><span class="cover-caption">{{category||'灵感好物'}} / 生活灵感记录</span></template></div></template>
